# 8. Search over the profile

**Wanted:** a line "Search" at the top of the sidebar, as in the Claude app. It searches all chats of the profile and the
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

## Place in the sidebar
```text
+ New
⌕ Search            ⌘K
```
- Two full-width lines above the chats: icon, word, and the shortcut in a quieter colour at the right. They stay
  in place while the list scrolls.
- The button for a new chat leaves the top bar, and no magnifier is added there. What remains is the button of
  the sidebar and the profile.
- The profile button gets a fixed width; a long name is cut off, with the whole name on hover.
- The sidebar is about 270px wide by default instead of 244px. A width the user has set stays.

**Tests:** a word form, a hit in an old message of a long chat, a setting by its Russian name, another profile, an
offline host, a long profile name at the smallest width.

## As built
- The shortcut of a line shows under the pointer and for the keyboard, as in Claude. ⌘N makes a new chat. A browser
  keeps ⌘N for itself; in the app it works.
- With a hidden sidebar there is no button for a new chat, only ⌘N.
- Two excerpts of a chat are two results; each opens its own place.
- Of settings, a harness row or a page opens, not a single control on it.
- The old search field above the list is gone.
