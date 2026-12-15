#include <WiFiS3.h>
#include "arduino_secrets.h"

WiFiSSLClient net;

// Tries an encrypted connection and reports the result.
void tryConnect(const char* host, int port) {
  Serial.print(host); Serial.print(":"); Serial.print(port); Serial.print(" -> ");
  Serial.println(net.connect(host, port) ? "OK" : "FAILED");
  net.stop();
}

void setup() {
  Serial.begin(115200);
  while (!Serial) {}
  Serial.println(WiFi.begin(SECRET_SSID, SECRET_PASS) == WL_CONNECTED ? "Wi-Fi OK" : "Wi-Fi FAILED");

  // Wait up to 10 s for the router to assign an IP address
  unsigned long start = millis();
  while (WiFi.localIP() == IPAddress(0, 0, 0, 0) && millis() - start < 10000) delay(100);
  Serial.print("IP address: ");
  Serial.println(WiFi.localIP());

  WiFiClient plain;  // unencrypted test: checks the basic internet connection
  Serial.print("www.arduino.cc:80 (unencrypted) -> ");
  Serial.println(plain.connect("www.arduino.cc", 80) ? "OK" : "FAILED");
  plain.stop();

  Serial.print("Broker address: [");
  Serial.print(MQTT_HOST);
  Serial.println("]");
  tryConnect("www.arduino.cc", 443);
  net.setCACert(MQTT_CA_CERT);  // trust EMQX's certificate for the next connection
  tryConnect(MQTT_HOST, 8883);

}

void loop() {}