// todo_printer.ino: Cloud to-do list printer for the Arduino UNO R4 WiFi.
// D2 button: print and remove a random item. D3 button: print and remove the item selected by the pot.
// The LED matrix (rotated 180 degrees) shows the selected position; the 1602A LCD shows its text.
// The list is saved in EEPROM. Items arrive through the Cloud variable newItem.
//
// Cloud variables: newItem (String, Read & Write, On change), listView (String, Read Only, On change)
// Wiring: printer D1->RXD, D0->TXD, GND->GND (printer on its own 9-24V supply). Buttons D2 and D3 to GND.
//   Pot: outer legs 5V and GND, middle leg A0. Leave A1 unconnected.
//   LCD: VSS->GND, VDD->5V, V0->contrast, RS->D7, RW->GND, E->D8, D4..D7->D9..D12, A->220R->5V, K->GND.

#include "Arduino_LED_Matrix.h"
#include <EEPROM.h>
#include <LiquidCrystal.h>
#include "thingProperties.h"

const uint8_t BTN_RANDOM = 2, BTN_SELECTED = 3, POT_PIN = A0, SEED_PIN = A1;
const uint8_t MAX_ITEMS = 40, MAX_LEN = 80, MAX_LINES = 20;
const uint8_t LCD_COLS = 16, PRINTER_COLS = 32;
const size_t  LIST_VIEW_MAX = 240;   // Cloud Strings may cap near 256 bytes
const unsigned long DEBOUNCE_MS = 50, POT_MS = 50, PAGE_MS = 2500;
const uint32_t MAGIC = 0x544F444F;   // marks valid saved data in EEPROM
const uint8_t RECEIPT_MODE[] = {0x1F, 0x2F, 0x0B, 0x00, 0x01, 0x00, 0x00};  // DFRobot: receipt (not label) mode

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

int selected = -1;     // pot selection (0 = oldest), -1 when the list is empty
int shownNumber = -1;  // number on the matrix; -1 forces a redraw
bool lcdDirty = true;
uint8_t lcdPage = 0;
unsigned long lastPotRead = 0, lastPageTurn = 0;

// ---------- List ----------

// Called after any change: updates the dashboard and makes the displays and pot catch up.
void refresh() {
  String view = String(store.count) + " items";
  for (uint8_t i = 0; i < store.count; i++) {
    String line = "\n" + String(i + 1) + ". " + store.items[i];
    if (view.length() + line.length() > LIST_VIEW_MAX) {
      view += "\n...";
      break;
    }
    view += line;
  }
  listView = view;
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
void addItem(const String& text) {
  if (store.count >= MAX_ITEMS) {
    Serial.println("List full: item not added");
    return;
  }
  char* out = store.items[store.count];
  size_t n = 0;
  for (size_t i = 0; i < text.length() && n < MAX_LEN; i++) {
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

// Non-blocking debounce: true once per press, never pauses (a pause would drop the Cloud connection).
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

// Sends a reply to the dashboard Messenger. The "> " prefix marks it as ours,
// so it's never read back as input (even when the Cloud resyncs after a reconnect).
void reply(const String& msg) {
  newItem = "> " + msg;
}

// Completes the one item matching `query` (lowercase). An exact match wins; otherwise the
// query must appear in exactly one item, so a vague query can't remove the wrong one.
void completeItem(String query) {
  query.trim();
  if (query.length() == 0) {
    reply("Type part of an item after \"done\"");
    return;
  }
  int match = -1, count = 0;
  String names;
  for (uint8_t i = 0; i < store.count; i++) {
    String item = store.items[i];
    item.toLowerCase();
    if (item == query) { match = i; count = 1; break; }  // exact match wins
    if (item.indexOf(query) >= 0) {
      match = i;
      count++;
      if (names.length() < 150) {  // keep the reply under the Cloud's size limit
        if (count > 1) names += " / ";
        names += store.items[i];
      }
    }
  }
  if (count == 0) { reply("No item matches \"" + query + "\""); return; }
  if (count > 1)  { reply(String(count) + " items match: " + names + ". Be more specific."); return; }
  reply("Done: " + String(store.items[match]));
  removeItem(match);
}

// Called when newItem changes. "done <text>" completes an item; anything else is added.
void onNewItemChange() {
  if (newItem.length() == 0 || newItem.startsWith("> ")) return;  // empty, or our own reply
  String text = newItem;
  String lower = text;
  lower.toLowerCase();
  if (lower.startsWith("done ")) {
    completeItem(lower.substring(5));
  } else {
    uint8_t before = store.count;
    addItem(text);
    reply(store.count > before ? "Added: " + text : "Not added: list full or no printable text");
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
  initProperties();
  ArduinoCloud.begin(ArduinoIoTPreferredConnection);
  setDebugMessageLevel(2);           // connection status in the Serial Monitor
  refresh();
}

void loop() {
  ArduinoCloud.update();
  readPot();
  updateMatrix();
  updateLcd();
  if (wasPressed(btnRandom) && store.count > 0) printAndRemove(random(store.count));
  if (wasPressed(btnSelected)) printAndRemove(selected);
  delayMicroseconds(random(100));  // timing dither: stops loop() syncing with the matrix refresh (uneven LEDs)
}