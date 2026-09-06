---
oneliner: Browser-based grid sequencer where two to four people co-edit one song live, music never stopping
tags: [music, sequencer, collaboration, realtime, strudel, webaudio, react, typescript, socketio, live-coding]
stack: [TypeScript, React, Vite, Node.js, SQLite, Socket.IO, Strudel]
generated: 2026-09-06
commit: b76ce4f
placeholder: false
---
Cimbaloop is a step-sequencer for building loops and songs, running entirely in the browser, where
two to four people can edit the same song at once with no submit button and no play-to-hear step —
edits hot-swap at the next cycle boundary. It began as a game that taught loop-building by having
players rebuild a removed layer from a real Strudel pattern, but a playtest found the editor itself
was the interesting artefact, so the game's board gave way to a full song model (tracks, parts,
sections, occurrences), a piano roll, a mixer, and real-time collaboration over a thin Socket.IO
relay. It is built on the Strudel pattern language (AGPL-3.0-or-later), is in active development
targeting a school/classroom deployment, and most core phases (R0-R4.5) are built and signed off.
