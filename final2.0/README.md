# To-do printer

A to-do list that lives on an Arduino UNO R4 WiFi and prints items on a thermal printer.
This repo holds the web page (`index.html`, served by GitHub Pages) and the board's sketch (`firmware/`).

The page and the board never talk directly. Both connect to a free EMQX Cloud Serverless MQTT broker:

| Topic | Sent by | Content |
|---|---|---|
| `todo-printer/list` | Board (retained) | Item count, then one item per line, oldest first |
| `todo-printer/inbox` | Page (retained) | Changes waiting for the board, one per line: `+text` adds, `-text` completes. The board applies them and clears the inbox |
| `todo-printer/status` | Board (retained) | `online`, or `offline` (published by the broker if the board drops off) |

The list itself is stored on the board, so the buttons, displays and printer keep working without internet.

### When the printer is offline

- Changes you make on the page wait in the inbox for as long as the printer is off; retained messages don't expire. They show as greyed (dithered) until the printer applies them.
- The page shows the list as it was when the printer was last online.
- If the board is powered but has no Wi-Fi, it retries with growing gaps (30 s up to 5 min). Each attempt pauses the buttons and displays for a few seconds.
- EMQX stops a Serverless deployment after 30 days with no client connections at all, and may delete it 30 days after that. Opening the page counts as a connection. If the deployment is stopped, restart it from the EMQX console; the list itself is safe on the board.

## 1. Set up the broker (EMQX Cloud Serverless, free quota)

1. Sign up at emqx.com and create a **Serverless** deployment.
2. In the deployment's billing settings, set the **spend limit to $0**, so going over the free monthly quota pauses the service instead of charging you.
3. Copy the deployment's connection address (ends in `emqxsl.com`). The board uses port 8883 (MQTT over TLS) and the page uses 8084 (secure WebSocket); both are set in the code.
4. Under **Access Control > Authentication**, add two logins:
   - `board`: used only by the Arduino
   - `web`: used by the page. You can delete and recreate this one to lock out a lost phone without touching the board.

## 2. Set up the board

1. Use the desktop Arduino IDE 2. The sketch no longer uses Arduino Cloud, so `thingProperties.h` isn't needed.
2. Update the board's Wi-Fi firmware: **Tools > Firmware Updater**. Encrypted (TLS) connections can fail on older firmware.
3. Install **ArduinoMqttClient** and **LiquidCrystal** from the Library Manager.
4. In `firmware/todo_printer/`, copy `arduino_secrets.example.h` to `arduino_secrets.h` and fill in your Wi-Fi details and the `board` login.
5. Upload, then open the Serial Monitor at 115200 baud. You should see `Connected to broker`.

The existing list in EEPROM is kept: the storage format didn't change.

## 3. Publish the page (GitHub Pages)

1. Push this repo to GitHub. `.gitignore` keeps `arduino_secrets.h` out of it; check that it isn't listed in `git status` before your first commit.
2. In the repo: **Settings > Pages > Build and deployment**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. After a minute the page is live at `https://<your-username>.github.io/<repo-name>/`.
4. Open it, enter the deployment address and the `web` login, and connect. Add it to your phone's home screen for an app-like shortcut.

## Security notes

- The page is public, but it holds no passwords. Without the `web` password it can't read or change anything.
- With **Remember on this device** checked, the password is saved in the browser's local storage. Any other page you host under the same `<username>.github.io` address can read it, so don't host untrusted pages there, and untick the box on shared devices.
- To revoke access, delete the `web` login in EMQX and create a new one.
- The free tier has no uptime guarantee, so the page may occasionally fail to connect for reasons outside your control.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Serial Monitor: `Broker connection failed, error -2` | TLS or network problem: update the Wi-Fi firmware, check `MQTT_HOST` |
| Serial Monitor: error `4` or `5` | Wrong `board` username or password |
| Page: "The broker rejected the username or password" | Wrong `web` login, or it was deleted in EMQX |
| Page shows "Printer offline" | Board unpowered or off Wi-Fi. Changes you make wait in the inbox and apply when it reconnects |
| Page shows "Waiting for printer" | The board has never connected to this deployment yet |
| Page can't connect after a long break | Deployment stopped after 30 days without connections: restart it in the EMQX console |
