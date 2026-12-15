// Copy this file to arduino_secrets.h (same folder) and fill in your values.
// arduino_secrets.h is listed in .gitignore so it never reaches GitHub.

#define SECRET_SSID    "Miss Piggy"
#define SECRET_PASS    "divaaaaa"

#define MQTT_HOST      "x2911258.aka.us-east-1.emqxsl.com"     // EMQX deployment address, no "wss://" or port
#define MQTT_USER      "Brietta"                                 // the board's EMQX login
#define MQTT_PASS      "todo"
#define MQTT_CLIENT_ID "todo-printer-board"                    // keep fixed so the broker can hold offline messages
