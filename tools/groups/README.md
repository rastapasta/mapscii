# Groups

The server behind Dotpath's **Groups**: people who travel together see each other on the map, chat (text, voice notes, photos, videos, PDFs and other files, replies, private messages, view-once media), call with voice or video, and suggest a better way to someone while they drive.

```
node tools/groups/groups.js serve                                   # port 2960
node tools/groups/groups.js serve --mail-command "sendmail -t" --mail-from "Dotpath <no-reply@example.org>"
```

(`mapscii-groups` instead of `node tools/groups/groups.js` once MapSCII is installed.)

In Dotpath, the server's address is `ws://the-computer:2960/groups`. A Dotpath served over HTTPS (Netlify, for example) can only reach a server over `wss://`, so put it behind HTTPS too, for example with Caddy (`reverse_proxy localhost:2960`) or a Cloudflare tunnel.

## Accounts

Everyone has an account: an email, a username and a password, and optionally a picture and a bio.

- **Signing up.** A six-digit code goes to the email. The account works once the code is typed in Dotpath. The code expires after 15 minutes, and 5 wrong tries end it.
- **Without `--mail-command`.** The emails, with their codes, are written in the server's output, for you to pass on.
- **Passwords.** Kept as scrypt hashes, one salt each. Sessions are kept as SHA-256 hashes and last 90 days.
- **Wrong passwords.** 8 wrong passwords for an email in 15 minutes make it wait.
- **Forgotten password.** A code to the email sets a new password and ends the other sessions.
- **Making a group.** Whoever makes a group is its admin.
- **Invitations.** They go to an email, with a code used once, and only the account of that email can use it. The admin sends it with the phone's email app, or by SMS, with the number and its country code.
- **Removed members.** Someone the admin takes out of a group loses it, even logged in: every connection is checked against the account's session and its membership.
- **The chat.** The admin chooses who is in the chat. Someone invited without it shares where they are and can guide, but neither sees the chat nor is listed in it.

## The chat

- **Files.** Up to 25 MB each. Kept in `files/` next to `groups.json`, and only given to people in the group's chat who can see the message.
- **View-once.** A view-once photo, video or voice note is given to each person one time, and never again to the one who sent it.
- **Deleting.** A message can be deleted for everyone for 60 minutes after it is sent; after that, only on one's own phone. Its file goes with it.
- **Editing.** Words can be edited for 15 minutes.
- **Ticks.** One tick: the server has the message. Two: every phone it is for has it. Two in colour: everyone it is for read it.
- **History.** The last 500 messages of each group are kept.

## Calls

Each phone in a call connects to each other one with WebRTC, and the server passes the connection details on. This is fine for a few people.

There is no relay server, so phones behind some networks can't reach each other. For those, a TURN server (coturn) would be needed.

## Kept

`groups.json` (readable only by its owner) and `files/` in `~/.local/share/mapscii-nodejs/groups`, or `--folder`.
