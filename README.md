# Jeopardy! Team Buzzer

A real-time Jeopardy game for one host screen and one phone per team. Teams join in a mobile browser using a six-digit room code or QR code. No app installation is required.

## Deploy on Render

1. In Render, choose **New + → Blueprint** and connect this GitHub repository.
2. Render detects `render.yaml`. Confirm the service creation.
3. When deployment finishes, open the service's `onrender.com` URL.
4. Click **Host a Game** and scan the QR code with each team's phone.

The app derives the public URL from the incoming request headers, so `PUBLIC_URL` is normally unnecessary. If you use a custom domain or reverse proxy that does not forward the host/protocol headers, set `PUBLIC_URL` to the public HTTPS base URL.

## Run locally

Requires Node.js 18 or newer.

```bash
npm install
npm start
```

Open `http://localhost:3000` on the host computer. Phones on the same Wi-Fi can join using the computer's local network address.

## Game flow

- Host creates a six-digit room.
- Each team joins once from a phone; up to four teams.
- Host selects a question and opens the buzzer.
- The server accepts the first buzz event and closes the buzzer for everyone else.
- Host reveals the answer and judges the response.
- Correct: awards the question value. Incorrect: deducts the value and reopens the buzzer for remaining eligible teams.
- Team and host sessions are restored after browser refreshes when the room is still active.

## Notes

Rooms are stored in memory. Use one server instance; restarting the server clears active games. Internet latency can affect which request arrives first, so for a party game have everyone use the same Wi-Fi where possible.
