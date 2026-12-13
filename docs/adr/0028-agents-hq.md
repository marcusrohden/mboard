# 28. The agents HQ: a top-down room beside the street

- Status: accepted (asked for by the user, 2026-12-13: "keep both, switchable")
- Qualifies: ADR 0024, for how the Agents view shows sessions; ADR 0025, for how a scene fills the view

## Context

Alongside the street, the person shared a reference for a second scene: a top-down pixel-art HQ at night. It has one workstation per kind of work, each named on a coloured pill, a warm glow around the desks, a wall of servers around an AI core, and a server annex with a holographic table, all on a dark navy floor. They asked to keep both scenes and to switch between them.

## Decision

- **The HQ is a second scene of the same city.** The engine draws a `CityScene`: where agents stand, how they walk, and how the scene paints itself. The street and the HQ are two scenes. Agents, drones, name tags, context gauges, clicks, the popover and the hidden agent list work the same in both. The list is named after the scene: "Agents in the city" or "Agents in the HQ". A third scene is one more class.
- **A City | HQ | Cards switch,** kept under the same `mboard.agentsLayout` key, which now also holds `hq`. A value stored before keeps meaning what it did. Switching scenes starts the scene afresh: agents appear in their places rather than walking over.
- **The room is original pixel art in the reference's spirit,** not a copy of it: drawn in code, like the street, in the theme's colours.
  - **The six stations:**
    - Executing: a terminal desk.
    - Researching: a desk of three screens with a radar, under the AI core.
    - Idle: a kitchen corner and a café table.
    - Planning: a desk with a network board.
    - Waiting on you: a desk with a bell and a blinking "!".
    - Delegating: the server annex, where drones hover over the holo table.
  - **The pills** name what an agent there is doing (RESEARCHING, EXECUTING and so on), in the stage's colour. The street's shop names, such as Data Archive, belong to a street.
  - **No brands:** the reference's social-media icons and its labels are left out.
- **Agents walk where nothing stands.** Sessions come in by a door in the left wall, walk the middle aisle, and leave by a door in the right wall. They reach the annex through its door. A test checks that every way between places, in and out, crosses no furniture, and that no place is on furniture. Drones fly in and out over the top. A station's pill sits below its agents or its desk, where their name tags can't cover it.
- **Labels stay in the room they have.** Each scene says how far over an agent's head its gauge and name tag may stack. The street has open sky and no limit. In the HQ, the bottom row's labels wrap into the two rows that fit before the top row's pills, keeping neighbours on alternating rows. A test checks that no agent's labels can cover another station's pill. Nothing is painted in front of agents.
- **It fills the view like the street, at the same size.** The HQ is 480×270, like the street, so the scale doesn't jump when switching. On a wider canvas the room grows sideways: the floor, walls and server wall reach the edges, with the stations kept in the middle. On a taller one, the room sits in the middle of a dark backdrop. Everything, down to each server's lights, is placed by position and worked out once per size, so resizing never reshuffles it.
- **Themes get an `hq` section** (backdrop, floor, walls, desks, metal, and how strongly screens light the floor), so a theme has to say how its HQ looks. Both themes have one.
- **Motion follows the engine's clock:** blinking servers, the core's pulse, the clock's hand, screens, steam and the turning holo table. Under reduced motion that clock stops, so the room holds still.

## Consequences

- A frame of the HQ costs the same as one of the street: about 1 ms at 700×300, drawn 3× in headless Chromium, so the city still costs a few percent of one core.
- Scenes now differ in where they sit in a bigger canvas, so the engine asks each scene for its anchor: the street sits on the bottom edge, the HQ in the middle.
