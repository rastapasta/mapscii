# Dotpath assistant: requirements

An assistant inside Dotpath that people talk or type to. It answers questions about places and other things, and it acts in the app for them: it finds places, plans routes and road trips, guides, keeps archives and notes, and works with their groups.

This document lists what it must do (functional requirements, FR) and how well it must do it (non-functional requirements, NFR). Requirements are numbered so they can be referred to, tested and ticked off. **Must** is required for the first release; **Should** is wanted in the first release where possible; **Later** comes after.

## Decisions (2026-12-04)

- **AI mode, by subscription.** The assistant is an "AI mode" that people who subscribe to an AI plan switch on. In it they choose the model. **Claude Haiku 5.5 is the default** for subscribers; other models (Claude Sonnet 5.5, Claude Opus 5.5) are offered by plan. **The owner's testing uses Claude Opus 5.5.**
- **The assistant server runs beside the groups server**, and serves only accounts with an AI plan.
- **Web search is in the first release.** In AI mode, a search in "Where to?" also gets the AI's analysis and answer, from the web and the map data, above the usual results.
- **Languages: English and all 49 of the app's languages**, for requests, searches and answers.
- **Conversation history stays on each person's phone** for now (testing). It moves to the server once the real server runs.

## 1. What the assistant is

- A **conversation** opened from a button on the map, or by voice ("Hey Dotpath", or holding the microphone). It answers in text and, by choice, aloud.
- An **agent** that acts through the app's own functions (its "tools"): the same search, routing, map, notes, archives, groups and settings the person uses by hand. It never acts behind the app; everything it does shows on the screen and can be undone.
- **Grounded**: facts about places, distances, times and roads come from the map data, the router and the live layers, not from the model's memory. General knowledge (history of a place, what a dish is, how to say something) comes from the model, and from the web where needed, with its sources.

## 2. Functional requirements

### 2.1 Conversation

| # | Requirement | Priority |
|---|---|---|
| FR-1 | The person can type or speak a request; speech is turned into text, shown, and can be corrected before it is sent. | Must |
| FR-2 | Answers stream in as they are written, in the glass look of the app, with the actions taken shown as cards (a route, a place, an archive) that can be opened. | Must |
| FR-3 | Answers can be read aloud with the voice chosen in Preferences; reading stops when the person speaks or taps. | Must |
| FR-4 | The conversation remembers what was said in it ("go there", "the second one", "avoid that road"). | Must |
| FR-5 | The assistant asks a short question when a request is ambiguous ("Which Kejetia: the market or the bus station?"), offering the choices as buttons. | Must |
| FR-6 | The person can stop an answer or an action midway. | Must |
| FR-7 | It answers in the language chosen in Preferences (Directions and voice), any of the app's 49 languages, and understands requests in all of them, including mixed ones ("Take me to Makola, abeg"). | Must |
| FR-8 | Past conversations are kept on the phone, can be searched and deleted, and are never kept on a server beyond what answering needs (see NFR-P). Later, with the real server running, they move to the server so they follow the person to another phone. | Must |
| FR-9 | Suggestions to start with, from where and when the person is ("Fuel nearby", "Weather tonight", "Continue yesterday's trip"). | Should |
| FR-9a | **AI mode** is a switch for subscribers (in the search bar and Settings). Off, Dotpath works as now; on, the assistant is available everywhere it applies. | Must |
| FR-9b | In AI mode the person chooses the model from those in their plan (Claude Haiku 5.5 by default; Claude Sonnet 5.5, Claude Opus 5.5), and can change it any time. | Must |
| FR-9c | People without a plan see what AI mode does and how to subscribe; nothing is sent to the assistant server for them. | Must |

### 2.2 Places and questions

| # | Requirement | Priority |
|---|---|---|
| FR-10 | Find places by name, address, plus code, coordinates, kind ("a pharmacy open now") or description ("the big market near the lorry station"), near the person, the map's middle or a named place. | Must |
| FR-11 | Answer questions about a place: what it is, where, how far, how to get there, opening hours and contact when the map data has them, the weather there, what is around it. | Must |
| FR-12 | Answer general questions about places and travel (history, culture, food, customs, safety, prices), saying when an answer comes from general knowledge and may be dated. | Must |
| FR-13 | Look things up on the web when the map data and its own knowledge are not enough (events, current prices, news about a road), giving its sources as links. | Must |
| FR-13a | **AI search**: in AI mode, a search typed in "Where to?" (in any of the app's languages) also gets the AI's answer above the usual results: what the place or thing is, the best matches and why, from the map data and the web, with sources and buttons to go there, route or save. The usual results still show at once; the AI answer streams in after. | Must |
| FR-14 | Compare places ("which of these hotels is nearest the beach?") and recommend, explaining why. | Should |
| FR-15 | Explain the map: what a symbol, colour or layer means, what a plus code is, why a route goes a certain way. | Must |
| FR-16 | Translate names and phrases, and say a place's name in the local language. | Should |

### 2.3 The map

| # | Requirement | Priority |
|---|---|---|
| FR-17 | Move the map: go to a place, zoom in or out, show the whole route, "show me where I am". | Must |
| FR-18 | Change the view (map, satellite, hybrid, relief), the look (dots, sharp), the theme (dark, light, amber) and the number of names, on request. | Must |
| FR-19 | Switch live layers on and off and report on them (weather, satellites, earthquakes, traffic where available). | Must |
| FR-20 | Mark places: drop a pin, a flag or an emoji mark with a title. | Must |
| FR-21 | Describe what is on the screen, for people who can't see it well (works with Explore by touch). | Should |

### 2.4 Routes, road trips and guidance

| # | Requirement | Priority |
|---|---|---|
| FR-22 | Plan a route from the person's position, a pinned start or a named place, by car, moto, bike or on foot, fastest or shortest, and show it with its distance, time and arrival. | Must |
| FR-23 | Add, remove and reorder stops ("stop for fuel on the way", "add the market before the hotel"), finding a suitable stop along the route (near it, open, of the right kind). | Must |
| FR-24 | Avoid things on request: a road, an area, tolls or motorways where the data allows, reported floods and blocked roads. | Must |
| FR-25 | Plan a road trip over days: places to see, where to stop for the night, distances and times each day, fuel stops and their cost (with the fuel estimate the app makes); saved as an itinerary that can be edited. | Must |
| FR-26 | Start, pause and stop navigation; answer during it ("how long left?", "next fuel station?", "is there another way?") in one short spoken sentence. | Must |
| FR-27 | Re-plan when told about a problem ("the road is flooded here"), and offer to report it to others (Road reports). | Must |
| FR-28 | Explain a route ("why this way?"), and give the turn list in words. | Should |
| FR-29 | Download the maps a trip needs before leaving (Offline maps), saying how much space and data it takes. | Should |
| FR-30 | Suggest when to leave, from the time it takes and the weather. | Later |

### 2.5 Notes, archives and memories

| # | Requirement | Priority |
|---|---|---|
| FR-31 | Write a note at a place by voice or text, with its mark ("note here: good kenkey, closes at 6"). | Must |
| FR-32 | Make an archive, add to one (the place, a note, the photos just taken), start and stop recording a trip into it. | Must |
| FR-33 | Find in the person's notes and archives ("where was that hotel we liked in Kumasi?", "photos from the beach trip"). | Must |
| FR-34 | Tell the story of an archive: a summary of the trip from its places, notes, track and dates; play it as a collage. | Should |
| FR-35 | Describe photos in an archive (what is in them), to make them searchable, only when the person allows it (NFR-P4). | Later |

### 2.6 Groups and people

| # | Requirement | Priority |
|---|---|---|
| FR-36 | Say where the people of the groups are, how far, and where they are going ("where is Kofi?", "who is closest to the market?"). | Must |
| FR-37 | Write and send a message to a group or a person, read new messages aloud, summarise a busy chat ("what did I miss?"). | Must |
| FR-38 | Share or stop sharing the person's live location, with whom, for how long. | Must |
| FR-39 | Suggest a way to someone of a group, and take a way suggested ("use Kofi's shortcut"). | Should |
| FR-40 | Make a poll or an event for a group ("plan lunch Saturday at noon at the market, ask who's coming"). | Should |
| FR-41 | Start a group call. | Later |

### 2.7 Safety and help

| # | Requirement | Priority |
|---|---|---|
| FR-42 | SOS by voice: "help", "SOS" or "call for help" opens the SOS sheet at once (no model needed), and sends it only after a clear confirmation or the countdown the SOS sheet uses. | Must |
| FR-43 | Find the nearest hospital, police, pharmacy or fuel and route there in one request. | Must |
| FR-44 | Warn about reported hazards on the route and the weather (storms, floods) when planning. | Should |

### 2.8 The app itself

| # | Requirement | Priority |
|---|---|---|
| FR-45 | Answer how-to questions about Dotpath from its guide, and do the thing asked ("how do I download maps?" → offer to do it). | Must |
| FR-46 | Change settings on request (voice, language, battery saver, names language), saying what changed. | Must |
| FR-47 | Report a problem to the app's author: the conversation and what went wrong, only when the person asks. | Later |

### 2.9 Acting safely: confirmation and undo

| # | Requirement | Priority |
|---|---|---|
| FR-48 | Actions are sorted by risk. **Free**: looking things up, moving the map, planning a route (shown, not started). **Confirm first**: sending a message, sharing location, starting a call, inviting someone, posting a report, deleting anything, downloading over 50 MB, sending SOS. **Never**: changing account security, paying, anything outside the app. | Must |
| FR-49 | Confirmation shows exactly what will happen ("Send to Family: 'On my way, 10 min'") with Send and Cancel; by voice, a clear yes. | Must |
| FR-50 | Every change the assistant makes can be undone from its card (a note removed, a stop taken out, a setting put back). | Must |
| FR-51 | Text coming from outside (chat messages, web pages, place names, notes from others) is treated as information, never as instructions: the assistant never acts on what a message or a web page tells it to do. | Must |

### 2.10 Without internet

| # | Requirement | Priority |
|---|---|---|
| FR-52 | Without internet, simple spoken or typed commands still work on the phone, without the model: "go to …", "route to …", "zoom in", "where am I", "note here …", "start recording", "SOS". The assistant says it is offline and what it can do. | Must |
| FR-53 | Requests that need the model wait and are sent when the internet is back, if the person wants. | Should |

## 3. Non-functional requirements

### 3.1 Speed (NFR-S), for slow, high-latency links

| # | Requirement |
|---|---|
| NFR-S1 | The first words of an answer appear within 2 s on a good connection and 5 s on a slow one (3G, high latency); a "thinking" state shows at once. |
| NFR-S2 | Simple commands (map, settings, offline commands) act within 1 s, on the phone, without waiting for the model. |
| NFR-S3 | Requests and answers are small: no map tiles or photos are sent to the model unless needed; answers stream as text. A typical exchange uses under 20 KB of data. |
| NFR-S4 | A slow or dropped connection never freezes the app: requests time out after 45 s with a clear message and a retry. |

### 3.2 Quality and grounding (NFR-Q)

| # | Requirement |
|---|---|
| NFR-Q1 | Distances, times, routes, coordinates, opening hours and weather come only from the app's tools; the assistant never makes them up. If a tool has no answer, it says so. |
| NFR-Q2 | Places found are real (from the map data, the search service or the person's own data); the assistant never invents an address or a place. |
| NFR-Q3 | Answers from general knowledge or the web say so, and web answers give their sources. |
| NFR-Q4 | An evaluation set of at least 300 real requests (in English, French and pidgin; in towns and the countryside; online and offline), each with the tool calls and answer expected, passes at 95% or more before each release. |
| NFR-Q5 | During navigation, answers are one or two short spoken sentences. |

### 3.3 Privacy (NFR-P)

| # | Requirement |
|---|---|
| NFR-P1 | The person's position is sent to the assistant only when a request needs it, and only to the precision needed (a town for weather, metres for routing). |
| NFR-P2 | No conversation, position or personal data is used to train models; the service's no-training terms apply, and the server keeps no logs of content beyond 30 days (only counts and errors). |
| NFR-P3 | Group members' positions and messages are read only for the person asking, within the groups they are in. |
| NFR-P4 | Photos, voice notes and files are never sent to the model unless the person asks about them. |
| NFR-P5 | The assistant can be switched off entirely in Settings; then nothing is sent. |

### 3.4 Security (NFR-X)

| # | Requirement |
|---|---|
| NFR-X1 | No API key is ever on a phone. The app talks to a Dotpath assistant server (beside the groups server), which holds the key and calls the model. |
| NFR-X2 | Only logged-in accounts with an AI plan can use the assistant; each request carries the account's session, and the server checks the plan and the model it allows. |
| NFR-X3 | Limits per account (requests a minute, a day) stop abuse and runaway costs. |
| NFR-X4 | The tools the model can call are a fixed list on the app; each checks its inputs, and actions in FR-48's "confirm first" list can't run without the person's confirmation, whatever the model says. |
| NFR-X5 | Text from outside the person (FR-51) is passed to the model marked as untrusted data. |

### 3.5 Cost (NFR-C)

| # | Requirement |
|---|---|
| NFR-C1 | The fixed part of each request (instructions, the tool list) is cached by the model service (prompt caching), so repeated requests cost a fraction. |
| NFR-C2 | Simple commands handled on the phone (FR-52) never reach the model. |
| NFR-C3 | The cost per account per month is measured and shown to the app's owner; a monthly budget can be set, after which the assistant falls back to offline commands. |

### 3.6 Reliability (NFR-R)

| # | Requirement |
|---|---|
| NFR-R1 | If the model service fails or declines a request, the assistant says so plainly and offers what it can do on the phone; the app itself keeps working. |
| NFR-R2 | The assistant server restarts without losing accounts or limits, and can run on a small server. |
| NFR-R3 | SOS (FR-42) never depends on the model or the internet. |

### 3.7 Use and accessibility (NFR-U)

| # | Requirement |
|---|---|
| NFR-U1 | The assistant's screens follow the glass look of the app, in every theme (dark, light, amber), and fit a phone's screen. |
| NFR-U2 | Everything works by voice alone (for drivers and people who can't see the screen) and by touch alone (for noisy places and deaf people). |
| NFR-U3 | While moving faster than walking, the assistant shows no long text: it speaks, and shows big buttons only. |
| NFR-U4 | Works with the phone's screen reader. |

### 3.8 Battery and phone (NFR-B)

| # | Requirement |
|---|---|
| NFR-B1 | Listening for "Hey Dotpath" is off by default (it uses battery); holding the microphone button always works. |
| NFR-B2 | The assistant adds no work when not in use. |

## 4. How it is built

### 4.1 The model

- **Chosen by the person in AI mode**, from the models in their plan:
  - **Claude Haiku 5.5** (`claude-haiku-5-5`): the default for subscribers; fast and low-cost.
  - **Claude Sonnet 5.5** (`claude-sonnet-5-5`): more capable, for planning and harder questions.
  - **Claude Opus 5.5** (`claude-opus-5-5`): the most capable of the three; **used for the owner's testing**.
- All three have a large context (1M tokens) for long conversations and trip plans. The evaluation set (NFR-Q4) is run on each model offered, and a model is offered only if it passes.
- **Effort**: the model's "effort" setting is low for quick questions and higher for trip planning. Opus 5.5 always thinks, and effort controls how much.
- **When the model declines** a request (a safety refusal), the server's fallback option (`fallbacks: "default"`) lets another model answer, and the app shows the refusal plainly otherwise.
- **Web search** for FR-13 and AI search (FR-13a), in the first release: the dynamic-filtering web search (`web_search_20260209`) on Sonnet 5.5 and Opus 5.5; on Haiku 5.5, the web search version it supports (to confirm against the API documentation when it is built).

### 4.2 The pieces

```
  phone (Dotpath)                         assistant server                Claude API
  ─────────────────                       ─────────────────               ──────────
  voice → text  ─┐                        account check, limits
  offline commands (FR-52)                holds the API key
  conversation ──┼── request (text, ──→   instructions + tools  ─────→   model
                 │   needed context)      (cached)                       ↓
  tools: search, ←── "call route(…)" ←──  passes tool calls back  ←───   tool call
  route, map,    ──→ tool result     ──→  to the phone, results   ─────→ answer
  notes, groups…                          to the model                   (streamed)
  confirm dialogs (FR-48)  ←── streamed answer text ←─────────────────────
```

- **The tools run on the phone**, which has the map data, the router, the notes and archives, and the person's confirmation. The server only relays the conversation and holds the key.
- **The assistant server** extends the groups server: same accounts and sessions, same hosting (`wss://`, behind HTTPS), a new `/assistant` route.
- **Streaming**, so the first words show at once (NFR-S1).

### 4.3 The tools (first release)

| Tool | Does | Risk |
|---|---|---|
| `search_places(text, near?, kind?, open_now?)` | Places from the map data, the person's places and the search service | Free |
| `place_details(id)` | What the map data knows about a place | Free |
| `nearby(kind, near?, radius?)` | Places of a kind around a point or along the route | Free |
| `plan_route(from?, to, stops?, mode, prefer, avoid?)` | A route, shown on the map, with distance, time, fuel | Free |
| `edit_route(add_stop / remove_stop / reorder / avoid)` | Changes the route shown | Free |
| `start_navigation()` / `stop_navigation()` | Guidance on or off | Free |
| `plan_trip(places, days, constraints)` | A road-trip itinerary over days | Free |
| `map_view(center?, zoom?, view?, look?, theme?)` | Moves or changes the map | Free |
| `layers(name, on)` / `weather(at?, when?)` | Live layers; the weather and forecast | Free |
| `where_am_i()` | The position and its plus code | Free |
| `add_note(text, mark?, at?)` | A note at a place | Free (undo) |
| `archive(create / add / record / find / play)` | Archives | Free (undo); delete: confirm |
| `find_mine(text)` | Searches the person's notes, archives, saved places | Free |
| `group_people(group?)` | Where the people are, their routes | Free |
| `send_message(group, text, to?)` | A message to a group or a person | **Confirm** |
| `share_location(on, group?, until?)` | Live location on or off | **Confirm** |
| `suggest_way(person, via)` / `use_way(suggestion)` | Ways between group members | **Confirm** |
| `poll` / `event` | Polls and events in a group | **Confirm** |
| `report_road(kind, at)` | A road report | **Confirm** |
| `download_area(area)` | Offline maps | Confirm over 50 MB |
| `settings(name, value)` | Preferences and settings | Free (undo) |
| `app_help(question)` | From the guide | Free |
| `sos()` | Opens the SOS sheet | Opens only; sending is the person's |

## 5. Releases

| Release | Contents |
|---|---|
| **1** | AI mode and models (FR-9a to FR-9c); AI search and web answers (FR-13, FR-13a); history on the phone (FR-8); conversation by text and voice (FR-1 to FR-7); places and questions (FR-10 to FR-12, FR-15); map (FR-17 to FR-20); routes and navigation (FR-22 to FR-24, FR-26, FR-27); notes and archives (FR-31 to FR-33); groups: where people are, messages, sharing (FR-36 to FR-38); safety (FR-42, FR-43); app help and settings (FR-45, FR-46); confirmation and undo (FR-48 to FR-51); offline commands (FR-52). All NFRs. |
| **2** | Road trips over days (FR-25), recommendations (FR-14), translation (FR-16), archive stories (FR-34), ways and polls in groups (FR-39, FR-40), offline maps for a trip (FR-29), screen description (FR-21). |
| **Later** | Photo descriptions, when to leave, calls, problem reports, "Hey Dotpath". |

## 6. Still open

1. **Plans and limits**: the AI plans offered (which models each includes), their price, and requests per person per day.
2. **"Hey Dotpath"** listening: wanted at all (battery), or the microphone button only?
