# 8. Search over the profile

**Wanted:** a button with a magnifier left of the profile. It searches all chats of the profile and the
settings. The search of the agents (`chat-index.ts`) exists; people get the same one.

## The window
- Opens over the app, also with a keyboard shortcut (⌘K, if free). Arrows, Enter, Escape. Results while typing.
- Empty: the last chats.
- **Chats:** title, project, harness, time, and up to two excerpts with the words marked and who said them:
  the same hits in the same order an agent gets from `search_chats`.
- **Settings:** pages and single settings, such as "Config folder" or "Theme". A choice opens the page at that
  place. A fixed list with synonyms, in Russian and English, next to the settings themselves.
- A click on an excerpt opens the chat **at that message** and marks it for a moment. The window loads the last
  40 messages, so it has to load around the hit.
- Nothing found: says so and offers to search without the last word.

## Scope
- The active profile only. No chats of websites and none that were deleted, as for agents.
- Chats of other machines: each machine searches its own index and the window merges the lists. A machine that
  is offline or too old is named; the others still answer.
- Sessions of the harnesses that were never imported come last, under their own heading, with "Import". They
  do not get into the sidebar by being found ([3](03-import-as-copy.md)).
- It does not need the switch that lets agents read chats: nothing leaves the machine, and no journal is kept.

## Room at the top
Order: sidebar, search, profile, new chat. The button of the profile gets a fixed width, and a long name is cut
off, with the whole name on hover.

With the buttons of the macOS window there are only about 45px left for the name at the default width of 244px,
and less at the minimum of 200px. A fixed width alone does not solve that. Proposal: about 72px for the
profile and a wider sidebar in the macOS window, about 270px, also as its minimum (**to confirm**).

**Tests:** a word form, a hit in an old message of a long chat, a setting by its Russian name, another profile, an
offline host, a long profile name at the smallest width.
