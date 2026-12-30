# Profiles and what they point at

Agreed on Dec 30, 2026. What is not there yet is marked *planned*, and the order of the work is at the end.

**A profile groups chats and owns nothing else.** Logins, vaults and hosts are records of their own, and a profile points at them. So two profiles can
share one, and each can have one of its own.

| | Points at | How many |
| --- | --- | --- |
| **Profile** | logins, a vault, hosts | any number of logins and hosts, exactly one vault |
| **Login** of an agent | the host that it lives on | used by any number of profiles |
| **Vault** | – | used by any number of profiles |
| **Host** | the relay | used by any number of profiles |
| **Relay** *(planned)* | – | one for all of Vibeness: a setting, and not a record of a profile |

Removing a profile removes what points from it, and never what it points at. That is removed by itself, and says before who uses it.

## Logins

An agent and an account: the login **of this computer**, one that is **kept by Vibeness** in a folder of its own, or one in a **folder the user has chosen**.

- **It lives on one host**, because its files are there. Which relay it is reached through follows from the host, so it points at none itself.
- A profile may have several logins of one agent. One is the **main** one: new chats, terminals and agents that are started by other agents have it.
- **A chat keeps the login it was begun with.** Its session is in the folder of that login. Another main login changes only what begins afterwards.
- Beside the message, another login of the profile can be chosen for the next chat alone. That does not change the main one.
- A login that is gone does not take its chats along: they go on with the main one of their profile, whose agent is told what was said.
- The login of the computer is always there. The only login that a profile has cannot be taken away from it.
- An agent that cannot keep logins apart, such as Antigravity, has one for everybody and no record here.
- *Not there yet:* choosing among the logins of a host. On a host, a profile has the one that it began with there: the first profile that of the machine, any
  other one of its own. They are not shared between profiles or named from the desktop.
- *Planned:* a login by a key of an API. It names a vault and a key in it, so it also works in a profile with another vault, which does not see that vault.

## Vaults

A list of keys and values (`base/vaults.ts`; the page and the tools are in `features/vibeness--vault`).

- **One for each profile**, or the same key could be in two and nobody would know which counts. A new profile gets an empty one, and can have one that is
  there already. One outlives its profile, unless it is empty; what nobody has can be deleted.
- **A name is for people**: “Stripe, test” is as good as `STRIPE_KEY`. It says nothing about the variable that a secret goes into, so one can be `STRIPE_KEY` here and
  `NEXT_STRIPE_SECRET` there.
- A window shows the names. A value is never shown again once it is saved. An agent learns only the names in the vault of the profile of its chat.
- All is in `data/vaults.json`, only for the user (600). On a Mac the values in it are sealed (AES-256-GCM) with one key, which is in the keychain; elsewhere
  they are as they were entered. Vaults separate, they do not protect: agents run as the user.
- The file has the number of its format. One of a later version, or one that cannot be read, is left alone, and the page says why there are no vaults.
- They stay with the user, and a server has none. Every entry has an id and the time of its last change, so that a phone can have a copy later.

**An agent asks for a secret in a file**, such as `STRIPE_KEY` in `.env`:

1. It looks at the names (`vibeness--vault_names`) and calls `vibeness--vault_write` with the secret that it wants, the variable as this project needs it, the file, and why. If none of the
   names is the right one, it says how the user would call it. The value is in neither the chat nor the answer of the tool.
2. The user sees all of that above the message field, with the host and the chat, and allows or refuses it. They choose which secret it is, or enter a value,
   which goes into the vault, too, under a name that they can change. One that is there already stays. It says that the agent will be able to read the file.
3. Vibeness writes the file itself: the line of that name is changed or added, and nothing else. The file is only for the user (600). One that is not in UTF-8 is not touched.

- It is allowed once, for this variable and this file. A request waits for a day, also while the core changes. An agent that does not wait any more gets a message.
- Only in the folder of the chat, and not through a link that leads out of it. Only files for variables: `.env`, `.env.local`, `prod.env`, `.dev.vars`; no `.envrc`,
  because a shell runs it, and no examples. Never one that git tracks; what git would take goes into the `.gitignore` beside it first.
- All of that is looked at when the agent asks, and again before writing. If the file has changed in between, so that another line would be written than the
  user has seen, nothing is written and the card shows it anew.
- One card at a time. Whatever changes in a request makes another card of it, without what was entered, and it can be allowed only after a second: a host
  could else put another request under the pointer.
- The changes of an answer do not show the file: what git ignores from now on is left out of them, although it was looked at before.
- No agent has a tool that allows it, and neither has one that a page has begun.
- **On a host** the request and the file are there and the vault is here: the core of the desktop sends the one value, sealed like everything else, when the
  user has allowed it. The host is told no names.

## The relay

There is no Vibeness Cloud any more: no accounts, no payment. The user has a relay of their own, which passes on what is sealed and cannot read it.

- **One for each user.** Work and private life need no second one, because it sees neither. Its address is kept with every host and in every pairing link, and not only in the
  settings, so a second one would change no format.
- **It has one key**, which every computer of the user knows. Whoever shows that they know it may use the relay; it has no list and no database. Letting somebody into a computer is the
  matter of that computer alone.
- **No certificate and no domain**: the key is never sent, and the rest is sealed. An address such as `http://203.0.113.7:1530` is enough.
- Two ways to have one: **on a server of the user** that is reached from the internet, or **on Cloudflare Workers**. *Planned:* an agent sets up the first, and Vibeness itself brings
  the second there with a token.
- **This computer can be a host, too**, when the user turns that on. A phone will see its chats that way.
- *Not yet:* notifications, because a phone can only be woken with the key of the application; and allowing a request for a secret from another device.

## The order

1. Logins. 2. Vaults, with the tool for files. 3. The relay without accounts, and this computer as a host. 4. Setting one up, in Settings. 5. Vibeness Cloud goes from the
application, the installer and the documents.
