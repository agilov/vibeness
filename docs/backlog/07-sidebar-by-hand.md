# 7. The user arranges the sidebar

**Rule:** nothing in the sidebar sorts, groups or moves by itself. The user decides about every place.

```text
Pinned chat          pinned: chats and groups
▾ Pinned group
─────────
New chat             the rest: chats and groups
▾ Group
    ▾ Group
        ▾ Group      no deeper than three
```

## Groups
- Any name; made, renamed and folded by hand. At most **three** levels.
- Chats and groups can be dragged: within a list, into a group, out of it. A group moves with all it contains.
- A drop that would make a fourth level is not offered, counting the levels inside the dragged group.
- Deleting a group never deletes chats: they move to where the group was.

## Pinned
- Pinning moves a chat or group to the **end** of the pinned ones, above all others.
- Pinned items are dragged among themselves only. Nothing else can be dropped between them, and they do not
  leave by dragging; that takes "Unpin".
- A chat pinned from a group leaves it. Unpinned, it goes back there, or to the top of the rest if the group
  is gone.

## What follows from the rule
- A new or imported chat appears at the top of the rest and stays there until it is moved.
- Chats no longer rise when an agent has finished, so the line itself has to say it: working, waiting for
  you, finished and not read yet. A folded group shows the same for what it contains.
- "Group by", "Sort by" and "Last activity" go away. The search field is gone already; see [the search](08-search.md).
- At the first start the current order is kept.

## How
- Saved by the core per profile, not in the window: a tree of ids, atomically. A chat is host + id, so chats of
  other machines can be arranged, too, and keep their place while the machine is offline.
- An unknown id is ignored, a chat without a place goes to the top. A broken file costs the order, never a chat.
- Two windows: the last change wins, and the other one is told.
- Everything also works without dragging, from the menu: "Move to…", "Pin", up and down.
- While dragging: a line where it will land, a folded group opens after a moment, the list scrolls at its
  edges, Escape cancels.
- Subagents ([6](06-subagents.md)) stay below their chat and do not count as a level.

**Tests:** all moves between lists, the fourth level, pin and unpin, deleting a group, a restart,
an offline host, a new chat, keyboard only.

**Not now:** chats as tiles with an icon at the top (as in Dia). The user dropped it on Dec 24, 2026.

## As built
- `src/server/sidebar.ts`: the tree and all moves, without side effects, for core and window. Kept in
  `<vibeness home>/sidebar/<profile>.json`. The window sends the whole tree after a change.
- Chats of a machine that is met for the first time come below the others, in their order.
- Below the last item of a group, how far to the right the pointer is decides whether the item lands in it.
- "Read" is known per window (localStorage). A chat is read while it is open in a window with the focus.
- Keys: arrows, Enter, F2 renames, Alt+↑/↓ moves, Shift+F10 opens the menu. Dragging is for mouse and pen.
- What a line shows (harness, time, folder) is still a choice, next to "New group".
