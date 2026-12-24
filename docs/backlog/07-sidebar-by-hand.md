# 7. The user arranges the sidebar

**Rule:** nothing in the sidebar sorts, groups or moves by itself. The user decides about every place.

```text
[▣][▣][▣]            shortcuts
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

## Shortcuts
- A chat can become a tile at the top, as in the browser Dia. It has to get an icon of our set (lucide), and
  no two tiles have the same: icons in use cannot be chosen.
- The title shows on hover. The tile shows when the agent works or waits for the user. Tiles can be dragged.
- The chat also keeps its place in the list: a shortcut is another way to it (**to confirm**).

## What follows from the rule
- A new or imported chat appears at the top of the rest and stays there until it is moved.
- Chats no longer rise when an agent has finished, so the line itself has to say it: working, waiting for
  you, finished and not read yet. A folded group shows the same for what it contains.
- "Group by", "Sort by" and "Last activity" go away, and so does the search field of the list; see
  [the search](08-search.md).
- At the first start the current order is kept.

## How
- Saved by the core per profile, not in the window: a tree of ids, atomically. A chat is host + id, so chats of
  other machines can be arranged, too, and keep their place while the machine is offline.
- An unknown id is ignored, a chat without a place goes to the top. A broken file costs the order, never a chat.
- Two windows: the last change wins, and the other one is told.
- Everything also works without dragging, from the menu: "Move to…", "Pin", "Make shortcut…", up and down.
- While dragging: a line where it will land, a folded group opens after a moment, the list scrolls at its
  edges, Escape cancels.
- Subagents ([6](06-subagents.md)) stay below their chat and do not count as a level.

**Tests:** all moves between lists, the fourth level, pin and unpin, icons in use, deleting a group, a restart,
an offline host, a new chat, keyboard only.
