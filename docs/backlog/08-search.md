# 8. Search over the profile

**Wanted:** a search button in the top bar. It searches all chats of the profile and the
settings. The search of the agents (`chat-index.ts`) exists; people get the same one.

## The window
- Opens over the app, also with a keyboard shortcut (⌘K, Ctrl+K elsewhere), which works with a hidden sidebar, too. Arrows, Enter, Escape. Results while typing.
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

## Place
```text
[sidebar] [profile]              [search] [new chat]
```
- In the top bar, over the sidebar: the profile is only its icon, with the name on hover; search and new chat are
  at the right edge. The shortcuts, ⌘K and ⌘N, are in the tooltips.
- The sidebar is 270px wide by default. A width the user has set stays.
- With a hidden sidebar the same buttons stand next to each other.

**Tests:** a word form, a hit in an old message of a long chat, a setting by its Russian name, another profile, an
offline host, a long profile name at the smallest width.

## As built
- Lines "New" and "Search" in the sidebar, as in Claude, were tried and dropped by the user on Dec 24, 2026.
- A browser keeps ⌘N for itself; in the app it works.
- Two excerpts of a chat are two results; each opens its own place.
- Of settings, a harness row or a page opens, not a single control on it.
- The old search field above the list is gone.
