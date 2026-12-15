// Copy this file to arduino_secrets.h (same folder) and fill in your values.
// arduino_secrets.h is listed in .gitignore so it never reaches GitHub.

#define SECRET_SSID    "your-wifi-name"
#define SECRET_PASS    "your-wifi-password"

#define MQTT_HOST      "abc123.ala.us-east-1.emqxsl.com"     // EMQX deployment address, no "wss://" or port
#define MQTT_USER      "board"                                 // the board's EMQX login
#define MQTT_PASS      "board-password"
#define MQTT_CLIENT_ID "todo-printer-board"                    // keep fixed so the broker can hold offline messages
