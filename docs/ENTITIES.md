# Profiles and what they point at

Agreed on Dec 30, 2026. What is not there yet is marked *planned*, and the order of the work is at the end.

**A profile groups chats and owns nothing else.** Logins, vaults and hosts are records of their own, and a profile points at them. So two profiles can
share one, and each can have one of its own.

| | Points at | How many |
| --- | --- | --- |
| **Profile** | logins, a vault, hosts | any number of logins and hosts, exactly one vault |
| **Login** of an agent | the host that it lives on | used by any number of profiles |
| **Vault** *(planned)* | – | used by any number of profiles |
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

## Vaults *(planned)*

A list of keys and values.

- **One for each profile**, or the same key could be in two and nobody would know which counts. A new profile gets an empty one, or one that is there already.
- A window shows the names. A value is never shown again once it is saved. An agent learns only the names in the vault of the profile of its chat.
- On a Mac the values are in the keychain. Elsewhere they are in a file that only the user can read. Vaults separate, they do not protect: agents run as the user.
- They stay with the user and never go to a host. Every entry has an id and the time of its last change, so that a phone can have a copy later.

**An agent asks for a secret in a file**, such as `STRIPE_KEY` in `.env`:

1. It calls a tool with the key, the file, the name in the file, and why. The value is in neither the chat nor the answer of the tool.
2. The user sees all of that on their devices, with the host and the chat, and allows or refuses it. It says that the agent will be able to read the value. If the vault has no such
   key, the value can be entered right there, and goes into the vault, too.
3. Vibeness writes the file itself: the line of that name is changed or added, and nothing else. The file is only for the user (600).

- It is allowed once, for this key and this file, and not for long.
- Only inside of the folder of the project, and not through a link that leads out of it. Never into a file that git tracks; if git would see it, `.gitignore` is offered.
- No agent has a tool that allows it. If the vault is asleep, the request waits.

## The relay *(planned)*

There is no Vibeness Cloud any more: no accounts, no payment. The user has a relay of their own, which passes on what is sealed and cannot read it.

- **One for each user.** Work and private life need no second one, because it sees neither. Its address is kept with every host and in every pairing link, and not only in the
  settings, so a second one would change no format.
- It knows the public key of its owner, and lets in whoever has a pass that is signed with it. It has no database.
- Two ways to have one: **on a server of the user** that is reached from the internet, set up by an agent, with a certificate for its IP address, so without a domain; or **on
  Cloudflare Workers**, brought there by Vibeness itself with a token from a vault.
- This computer can be a host, too, so that a phone sees its chats.
- Phones cannot be woken by a relay of somebody else: that takes the key of the application. Whether there is a small service for that is open.

## The order

1. Logins. 2. Vaults, with the tool for files. 3. The relay without accounts, and this computer as a host. 4. Setting one up, in Settings. 5. Vibeness Cloud goes from the
application, the installer and the documents.
