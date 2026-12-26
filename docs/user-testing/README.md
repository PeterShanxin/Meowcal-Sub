# Simulated users

Agents play different kinds of people who start the app for the first time, or who come
back to it for an evening. They see pictures of the real interface, click, press keys and
wait. They leave when they have had
enough. The result is a list of places where people got stuck, each with its picture.

Use it after a change to the first run or to a session, and before a release. It is not a merge gate, and
it does not replace the [manual gate](../AGENT_GUIDE.md#manual-gate).

## How it works

1. **Record.** `record.mjs` opens the real frontend in Edge and answers for the native
   side. It takes a few likely paths to the goal, tries what else each screen offers, and
   saves every screen and what each action led to.
2. **Play.** Each tester is an agent with one [persona](../../scripts/user-tester/personas).
   Its only tool is `play.mjs`. It gets a picture, not the code, the script or the other
   runs. Text that the person would skip is blurred until they stop to read it. A tester
   who sees nothing new for several actions loses patience, and the run ends.
3. **Report.** `report.mjs` lists what bothered the testers. An agent groups it, and the
   script counts how many runs met each problem.

An action that was never recorded pauses the tester. Record that path, and a new agent
carries on where the last one stopped. Most runs need no pause or one. The keyboard
persona needs more, because each Tab is an action.

## Run it

You need a browser for the first command. Set `MEOWCAL_BROWSER_CHANNEL` to use another one
than Edge. Run `npm ci --ignore-scripts` first.

```bash
node scripts/user-tester/record.mjs --scenario zh-anime
node scripts/user-tester/play.mjs new --persona student \
  --recording .local/user-tester/recordings/zh-anime --run .local/user-tester/runs/s1
```

`play.mjs new` prints the instructions for one agent. Give them to a new agent, and nothing
else. In Claude Code, use the `simulated-user` agent, which has only the tools that a tester
needs. Play a persona at least twice, because one run proves little. Read what the agent did
afterwards: a run that used any other command or file does not count.

| Size               | Runs                                                   | Use it for  |
| ------------------ | ------------------------------------------------------ | ----------- |
| Small, the default | Two runs each of the personas that the change concerns | a UI change |
| Full               | Three runs of every persona, and `zh-bad-network`      | a release   |

When an agent answers `PAUSED`, collect what the testers wait for, record it, and start a
new agent with the same instructions:

```bash
node scripts/user-tester/requests.mjs .local/user-tester/runs/* > .local/user-tester/jobs.json
jq '.[0].requests' .local/user-tester/jobs.json > .local/user-tester/requests.json
node scripts/user-tester/record.mjs --scenario zh-anime \
  --requests .local/user-tester/requests.json --budget 30
```

This adds to the recording. Do it once for each job in the file.

Then group and write:

```bash
node scripts/user-tester/report.mjs collect .local/user-tester/runs/* --out .local/user-tester/report
node scripts/user-tester/report.mjs write --out .local/user-tester/report
```

### Without a browser

The [User tester workflow](../../.github/workflows/user-tester.yml) records on a Windows
runner. Only a person or an agent starts it. The recording comes back in the log, so it
uses no artifact storage.

```bash
node scripts/user-tester/cloud.mjs --jobs .local/user-tester/jobs.json
```

A job is `{ "name", "scenario", "plant", "budget", "requests" }`. The first two are
required. Recordings with the same name are merged. A request is one screen and the actions
that the tester tried there; `requests.mjs` writes them.

## An evening of someone who comes back

The scenarios `zh-evening` and `en-evening-keyboard` start with a finished setup and the
area of last night. Two short films play one after the other. The second one opens in a
smaller window, so its subtitle is outside the area. The goal is a translated line of both
films, the session stopped, and the window closed.

Three personas use them: `second-evening`, `in-a-hurry` and `keyboard-evening`.

An evening pauses more often, because the film goes on under each action. Put the likely
next actions of all paused testers into one request file, and record once for all of them.

```bash
node scripts/user-tester/record.mjs --scenario zh-evening
node scripts/user-tester/play.mjs new --persona in-a-hurry \
  --recording .local/user-tester/recordings/zh-evening --run .local/user-tester/runs/e1
```

## Group the troubles

Between `collect` and `write`, one agent writes `findings.json` in the report directory:

```json
[
  {
    "title": "Install stays grey and nothing says why",
    "what": "What people saw, what they tried, and how it ended.",
    "troubles": ["s1-2", "p2-1"],
    "standIns": ["download"],
    "checked": "The code or the state that confirms it."
  }
]
```

- One finding has one cause. Put a trouble in one finding only.
- Look at the picture before you believe the words. Leave out a trouble that the picture
  does not show.
- Compare the finding with the first-run values and the stand-ins in `runs.json`. Name each
  stand-in that it depends on. A finding that exists only because of a stand-in is a fault
  of this tool, not of the app.
- A screen marked `broken` asked for something that no stand-in answers. Do not use it.
- `places` can name the same place in the other language, so that the script counts everyone
  who was there.

The script sets the severity from what happened: a tester stopped, was slowed, or was
annoyed. A tester who still got a translated line was not stopped. It counts the runs that
met the problem among the runs that reached the place.

## Check the testers

Plants are known problems in a scratch copy of the app. Record one, play it, and see
whether the testers find it. Do not tell them, and give the recording a name that says
nothing:

```bash
node scripts/user-tester/record.mjs --scenario zh-anime --plant silent-download --name r3
```

Do this again after a change to the prompt, the personas or the limits.
[First results](2026-12-23-first-run.md) has the numbers so far.

## What is not real

`STAND_INS` in [`native-side.mjs`](../../scripts/user-tester/native-side.mjs) is the list,
and each report repeats it. The first-run settings are read from the Rust source, because
the defaults in the frontend are different. The testers cannot see the website, the
installer, real capture, real reading, a second screen or real waiting times.

### A Windows version

The same testers could use the installed app in a Windows virtual machine. It would need:

- a disposable machine with a snapshot of a PC that never ran the app;
- a driver that takes a picture of the whole screen and sends real mouse and keyboard
  input, in place of `desktop.mjs`;
- a browser in the machine that plays a film with known subtitles;
- the model on a local server, so that a run does not download 1.1 GB;
- one machine for each tester, because real time cannot be shared or recorded once.

## Add a persona or a scenario

Add a file in `scripts/user-tester/personas`:

- `reads` is `glance`, `skim` or `everything`.
- `patience` is how much a person puts up with before they leave. An action that changes
  nothing, or goes back to a known screen, costs one. A small change costs half, and a new
  place restores all of it.
- `hands` limits what they can do.

A new computer or film goes into `scenarios.mjs`.
