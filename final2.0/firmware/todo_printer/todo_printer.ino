// todo_printer.ino: MQTT to-do list printer for the Arduino UNO R4 WiFi.
// D2 button: print and remove a random item. D3 button: print and remove the item selected by the pot.
// The LED matrix (rotated 180 degrees) shows the selected position; the 1602A LCD shows its text.
// The list is saved in EEPROM. The web page adds and completes items through an MQTT broker (EMQX Cloud Serverless).
//
// MQTT topics (all under TOPIC_ROOT):
//   list    Board publishes, retained: item count, then one item per line (oldest first).
//   inbox   Page publishes, retained: changes waiting for the board, one per line. "+text" adds an item,
//           "-text" completes the item with exactly that text. The board applies them, then clears the inbox.
//           Retained messages never expire, so changes wait safely however long the board is offline.
//   status  Board publishes, retained: "online", or "offline" (sent by the broker if the board drops).
//
// Wiring: printer D1->RXD, D0->TXD, GND->GND (printer on its own 9-24V supply). Buttons D2 and D3 to GND.
//   Pot: outer legs 5V and GND, middle leg A0. Leave A1 unconnected.
//   LCD: VSS->GND, VDD->5V, V0->contrast, RS->D7, RW->GND, E->D8, D4..D7->D9..D12, A->220R->5V, K->GND.
// Libraries: ArduinoMqttClient (Library Manager). WiFiS3, EEPROM, Arduino_LED_Matrix ship with the R4 core.

#include "Arduino_LED_Matrix.h"
#include <EEPROM.h>
#include <LiquidCrystal.h>
#include <WiFiS3.h>
#include <ArduinoMqttClient.h>
#include "arduino_secrets.h"  // Wi-Fi and broker credentials; never commit this file

const uint8_t BTN_RANDOM = 2, BTN_SELECTED = 3, POT_PIN = A0, SEED_PIN = A1;
const uint8_t MAX_ITEMS = 40, MAX_LEN = 80, MAX_LINES = 20;
const uint8_t LCD_COLS = 16, PRINTER_COLS = 32;
const unsigned long DEBOUNCE_MS = 50, POT_MS = 50, PAGE_MS = 2500;
const unsigned long RETRY_MIN_MS = 30000, RETRY_MAX_MS = 300000;  // reconnect backoff: 30 s doubling to 5 min
const uint32_t MAGIC = 0x544F444F;          // marks valid saved data in EEPROM
const uint8_t RECEIPT_MODE[] = {0x1F, 0x2F, 0x0B, 0x00, 0x01, 0x00, 0x00};  // DFRobot: receipt (not label) mode

#define TOPIC_ROOT "todo-printer/"
const char T_LIST[]   = TOPIC_ROOT "list";
const char T_INBOX[]  = TOPIC_ROOT "inbox";
const char T_STATUS[] = TOPIC_ROOT "status";

// 3x5 digits for the matrix: one byte per row, 3 low bits = pixels left to right.
const uint8_t GLYPHS[10][5] = {
  {7, 5, 5, 5, 7}, {2, 6, 2, 2, 7}, {7, 1, 7, 4, 7}, {7, 1, 7, 1, 7}, {5, 5, 7, 1, 1},
  {7, 4, 7, 1, 7}, {7, 4, 7, 5, 7}, {7, 1, 1, 1, 1}, {7, 5, 7, 5, 7}, {7, 5, 7, 1, 7},
};

// Full-matrix smiley shown when the list is empty: one row per entry, 12 bits = pixels left to right.
const uint16_t SMILEY[8] = {
  0b000000000000,
  0b000010010000,  // eyes
  0b000010010000,
  0b000000000000,
  0b001000000100,  // smile
  0b000100001000,
  0b000011110000,
  0b000000000000,
};

struct Store {
  uint32_t magic;
  uint8_t  count;
  char     items[MAX_ITEMS][MAX_LEN + 1];  // items[0] = oldest
};
static_assert(sizeof(Store) <= 8192, "List must fit in the R4's 8 KB EEPROM");

struct Button { uint8_t pin; int stable, last; unsigned long changed; };

Store store;
ArduinoLEDMatrix matrix;
LiquidCrystal lcd(7, 8, 9, 10, 11, 12);  // RS, E, D4, D5, D6, D7
Button btnRandom   = {BTN_RANDOM, HIGH, HIGH, 0};
Button btnSelected = {BTN_SELECTED, HIGH, HIGH, 0};
WiFiSSLClient net;
MqttClient mqtt(net);

int selected = -1;         // pot selection (0 = oldest), -1 when the list is empty
int shownNumber = -1;      // number on the matrix; -1 forces a redraw
bool lcdDirty = true;
bool listPending = true;   // list changed and hasn't been published yet
bool inboxPending = false; // inbox was applied and needs clearing
uint8_t lcdPage = 0;
unsigned long lastPotRead = 0, lastPageTurn = 0, lastConnectTry = 0, retryMs = RETRY_MIN_MS;

// ---------- List ----------

// Called after any change: queues a publish and makes the displays and pot catch up.
void refresh() {
  listPending = true;
  shownNumber = -1;
  lcdDirty = true;
  lastPotRead = 0;  // re-read the pot on the next loop
}

// Loads the saved list, or starts empty on first boot or if the saved data is invalid.
void loadList() {
  EEPROM.get(0, store);
  if (store.magic != MAGIC || store.count > MAX_ITEMS) {
    memset(&store, 0, sizeof(store));
    store.magic = MAGIC;
    EEPROM.put(0, store);
  }
  for (auto& item : store.items) item[MAX_LEN] = '\0';  // guarantee every slot is terminated
}

// Appends an item, keeping printable ASCII only (the printer and LCD can't show emoji or curly quotes).
void addItem(const char* text) {
  if (store.count >= MAX_ITEMS) {
    Serial.println("List full: item not added");
    return;
  }
  char* out = store.items[store.count];
  size_t n = 0;
  for (size_t i = 0; text[i] != '\0' && n < MAX_LEN; i++) {
    char c = text[i];
    if (c == '\n' || c == '\r' || c == '\t') c = ' ';
    if (c >= 32 && c <= 126 && !(c == ' ' && n == 0)) out[n++] = c;
  }
  while (n > 0 && out[n - 1] == ' ') n--;
  out[n] = '\0';
  if (n == 0) return;  // nothing printable

  store.count++;
  EEPROM.put(0, store);
  refresh();
}

// Removes an item; newer items shift down to keep oldest-to-newest order.
void removeItem(uint8_t i) {
  memmove(store.items[i], store.items[i + 1], (store.count - i - 1) * sizeof(store.items[0]));
  store.count--;
  memset(store.items[store.count], 0, sizeof(store.items[0]));
  EEPROM.put(0, store);
  refresh();
}

// Removes the oldest item whose text matches exactly. The page sends the exact text it displayed,
// so a completed item can't be confused with a different one after the list shifts.
void completeItem(const char* text) {
  for (uint8_t i = 0; i < store.count; i++) {
    if (strcmp(store.items[i], text) == 0) {
      removeItem(i);
      return;
    }
  }
  listPending = true;  // no match (already removed?): republish so the page corrects itself
}

// ---------- MQTT ----------

// Connects Wi-Fi and the broker if needed. Each attempt blocks for a few seconds, so after a failure
// the wait before retrying doubles (30 s up to 5 min): long offline stretches cause only rare pauses.
// The buttons, displays and printer keep working offline in between.
void maintainConnection() {
  if (mqtt.connected()) return;
  if (lastConnectTry != 0 && millis() - lastConnectTry < retryMs) return;
  lastConnectTry = millis();
  retryMs = min(retryMs * 2, RETRY_MAX_MS);  // reset to the minimum once connected

  if (WiFi.status() != WL_CONNECTED && WiFi.begin(SECRET_SSID, SECRET_PASS) != WL_CONNECTED) {
    Serial.println("Wi-Fi connection failed; will retry");
    return;
  }
  // WiFi.begin() can report success before the router assigns an IP address; connections fail until it does.
  unsigned long start = millis();
  while (WiFi.localIP() == IPAddress(0, 0, 0, 0) && millis() - start < 10000) delay(100);
  if (WiFi.localIP() == IPAddress(0, 0, 0, 0)) {
    Serial.println("No IP address from the router; will retry");
    return;
  }

  mqtt.setId(MQTT_CLIENT_ID);
  mqtt.setUsernamePassword(MQTT_USER, MQTT_PASS);
  mqtt.beginWill(T_STATUS, true, 1);
  mqtt.print("offline");        // the broker publishes this if the board disappears
  mqtt.endWill();

#ifdef USE_CA_CERT
  net.setCACert(MQTT_CA_CERT);  // trust EMQX's certificate (from arduino_secrets.h); set once Wi-Fi is up
#endif
  if (!mqtt.connect(MQTT_HOST, 8883 /* MQTT over TLS */)) {
    Serial.print("Broker connection failed, error ");
    Serial.println(mqtt.connectError());  // -2: TLS/network problem, 4/5: wrong username or password
    return;
  }
  mqtt.subscribe(T_INBOX, 1);  // the broker sends the retained inbox right away
  retryMs = RETRY_MIN_MS;
  mqtt.beginMessage(T_STATUS, true, 1);
  mqtt.print("online");
  mqtt.endMessage();
  listPending = true;  // make sure the page has the current list
  Serial.println("Connected to broker");
}

// Applies the page's inbox: one change per line, "+text" adds, "-text" completes.
void onMqttMessage(int size) {
  char line[MAX_LEN + 2];
  int n = 0;
  bool applied = false;
  while (true) {
    int c = mqtt.available() ? mqtt.read() : -1;
    if (c == '\n' || c == -1) {                   // end of a line, or of the message
      line[n] = '\0';
      if (n >= 2 && line[0] == '+') { addItem(line + 1); applied = true; }
      if (n >= 2 && line[0] == '-') { completeItem(line + 1); applied = true; }
      n = 0;
      if (c == -1) break;
    } else if (n < (int)sizeof(line) - 1) {
      line[n++] = c;                                // characters past the length limit are dropped
    }
  }
  if (applied) inboxPending = true;  // cleared from loop(), not from inside this callback
}

// Empties the retained inbox once its changes are applied (an empty retained message deletes it).
void clearInbox() {
  if (!inboxPending || !mqtt.connected()) return;
  mqtt.beginMessage(T_INBOX, true, 1);
  if (mqtt.endMessage()) inboxPending = false;
}

// Publishes the list as a retained message: the count, then one item per line.
// The count line means the payload is never empty (an empty retained message would erase it).
void publishList() {
  if (!listPending || !mqtt.connected()) return;
  String count = String(store.count);
  unsigned long size = count.length();
  for (uint8_t i = 0; i < store.count; i++) size += 1 + strlen(store.items[i]);

  mqtt.beginMessage(T_LIST, size, true, 1);
  mqtt.print(count);
  for (uint8_t i = 0; i < store.count; i++) {
    mqtt.print('\n');
    mqtt.print(store.items[i]);
  }
  if (mqtt.endMessage()) listPending = false;  // on failure, try again next loop
}

// ---------- Word wrap ----------

// Splits text into lines of at most `width` characters, breaking at spaces.
// Only a word longer than `width` gets split. Returns the number of lines.
uint8_t wrapText(const char* text, uint8_t width, size_t starts[], uint8_t lens[]) {
  size_t len = strlen(text), pos = 0;
  uint8_t count = 0;
  while (count < MAX_LINES) {
    while (pos < len && text[pos] == ' ') pos++;
    if (pos >= len) break;

    size_t lineLen = min(len - pos, (size_t)width);
    if (pos + lineLen < len && text[pos + lineLen] != ' ') {
      size_t brk = pos + lineLen;                   // back up to the last space that fits
      while (brk > pos && text[brk] != ' ') brk--;
      if (brk > pos) lineLen = brk - pos;           // else: one long word, hard split
    }
    starts[count] = pos;
    lens[count++] = lineLen;
    pos += lineLen;
  }
  return count;
}

// ---------- Output ----------

void printAndRemove(int i) {
  if (i < 0 || i >= store.count) return;  // empty list
  size_t starts[MAX_LINES];
  uint8_t lens[MAX_LINES];
  uint8_t lines = wrapText(store.items[i], PRINTER_COLS, starts, lens);

  Serial1.print("\n\n\nTODO\n\n");
  for (uint8_t l = 0; l < lines; l++) {
    Serial1.write(store.items[i] + starts[l], lens[l]);
    Serial1.write('\n');
  }
  Serial1.print("\n\n\n");  // feed past the tear bar
  removeItem(i);
}

// Draws the selected position centred, or a smiley when the list is empty.
// Everything is rotated 180 degrees. Redraws only on change.
void updateMatrix() {
  int number = selected + 1;
  if (number == shownNumber) return;
  shownNumber = number;

  uint8_t frame[8][12] = {};
  if (number == 0) {
    for (uint8_t row = 0; row < 8; row++)
      for (uint8_t col = 0; col < 12; col++)
        if ((SMILEY[row] >> (11 - col)) & 1)
          frame[7 - row][11 - col] = 1;  // rotation: mirror x and y
    matrix.renderBitmap(frame, 8, 12);
    return;
  }

  uint8_t digits[2], count;
  if (number < 10) { digits[0] = number; count = 1; }
  else             { digits[0] = number / 10; digits[1] = number % 10; count = 2; }

  int x0 = (12 - (count * 4 - 1)) / 2;
  for (uint8_t d = 0; d < count; d++)
    for (uint8_t row = 0; row < 5; row++)
      for (uint8_t col = 0; col < 3; col++)
        if ((GLYPHS[digits[d]][row] >> (2 - col)) & 1)
          frame[6 - row][11 - (x0 + d * 4 + col)] = 1;  // rotation: mirror x and y
  matrix.renderBitmap(frame, 8, 12);
}

// Writes one LCD row padded with spaces (instead of lcd.clear(), which flickers).
void lcdRow(uint8_t row, const char* text, uint8_t len) {
  lcd.setCursor(0, row);
  for (uint8_t i = 0; i < LCD_COLS; i++) lcd.write(i < len ? text[i] : ' ');
}

// Shows the selected item word-wrapped; items over 2 lines rotate pages every PAGE_MS.
void updateLcd() {
  static int shownIndex = -2;
  bool changed = lcdDirty || selected != shownIndex;
  if (!changed && millis() - lastPageTurn < PAGE_MS) return;
  lastPageTurn = millis();
  if (changed) {
    shownIndex = selected;
    lcdDirty = false;
    lcdPage = 0;
  }

  if (selected < 0) {
    if (changed) { lcdRow(0, "All done!", 9); lcdRow(1, "", 0); }
    return;
  }
  const char* item = store.items[selected];
  size_t starts[MAX_LINES];
  uint8_t lens[MAX_LINES];
  uint8_t lines = wrapText(item, LCD_COLS, starts, lens);
  uint8_t pages = max(1, (lines + 1) / 2);
  if (!changed) {
    if (pages == 1) return;
    lcdPage = (lcdPage + 1) % pages;
  }
  for (uint8_t row = 0; row < 2; row++) {
    uint8_t l = lcdPage * 2 + row;
    lcdRow(row, l < lines ? item + starts[l] : "", l < lines ? lens[l] : 0);
  }
}

// ---------- Input ----------

// Non-blocking debounce: true once per press, never pauses.
bool wasPressed(Button& b) {
  int reading = digitalRead(b.pin);
  if (reading != b.last) { b.changed = millis(); b.last = reading; }
  if (millis() - b.changed > DEBOUNCE_MS && reading != b.stable) {
    b.stable = reading;
    return reading == LOW;
  }
  return false;
}

// Reads the pot every POT_MS (constant reads disturbed the matrix refresh).
// Hysteresis: the knob must pass a quarter-slice beyond a boundary before the selection changes.
void readPot() {
  if (millis() - lastPotRead < POT_MS) return;
  lastPotRead = millis();
  if (store.count == 0) { selected = -1; return; }
  float pos = analogRead(POT_PIN) * store.count / 1024.0f;
  if (selected < 0 || selected >= store.count || pos < selected - 0.25f || pos > selected + 1.25f) {
    selected = constrain((int)pos, 0, store.count - 1);
  }
}

// ---------- Main ----------

void setup() {
  Serial.begin(115200);
  Serial1.begin(115200);
  pinMode(BTN_RANDOM, INPUT_PULLUP);
  pinMode(BTN_SELECTED, INPUT_PULLUP);
  matrix.begin();
  lcd.begin(LCD_COLS, 2);
  randomSeed(analogRead(SEED_PIN));  // noise on the unconnected pin
  delay(500);                        // let the printer boot
  Serial1.write(RECEIPT_MODE, sizeof(RECEIPT_MODE));

  loadList();
  mqtt.onMessage(onMqttMessage);
}

void loop() {
  maintainConnection();
  mqtt.poll();       // receives commands; calls onMqttMessage
  publishList();     // publish the updated list first, so the page never shows items briefly vanishing
  clearInbox();
  readPot();
  updateMatrix();
  updateLcd();
  if (wasPressed(btnRandom) && store.count > 0) printAndRemove(random(store.count));
  if (wasPressed(btnSelected)) printAndRemove(selected);
  delayMicroseconds(random(100));  // timing dither: stops loop() syncing with the matrix refresh (uneven LEDs)
}
