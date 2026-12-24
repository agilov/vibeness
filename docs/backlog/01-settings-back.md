# 1. Back to chats from Settings

**Now:** Settings replaces the whole sidebar. The way back, "← Chats", is at the top; the Settings button at
the bottom is gone. Escape does nothing.

**Wanted**
- While Settings is open, the place of the Settings button at the bottom holds "← Chats": same position and
  size, so a second click on the same spot goes back.
- No back button at the top. The "Settings" heading stays.
- Escape goes back to the chats, also with the sidebar hidden.

**Rules**
- Escape closes one layer at a time: a menu, dialog or popover first. From a focused page (profile editor,
  sign-in terminal) it returns to Settings, the next one to the chats.
- With the focus in a text field that has text in it, the first Escape only leaves the field.

**Tests:** the button, Escape, Escape with something open on top, Escape in a field, hidden sidebar.
