# 25. The agents city fills the Agents view

- Status: accepted (asked for by the user, 2026-12-13)
- Qualifies: ADR 0024, for how the city is sized and scaled

## Context

ADR 0024 scaled the 480×270 street by the largest whole number that fit, so every pixel stayed square. In most windows that left wide empty bands around the city, and a wide, short window fell to 1×, with small shops in a large frame. The person asked for the city to use all the space it has and to follow the window as it changes.

## Decision

- **The street stays 480×270; the city grows around it.** The street is the six shops, the pavement and the road. The canvas is at least that big and grows to the shape of the space left in the Agents view. The street stays centred on its bottom edge. The sky, skyline, road, traffic and rain reach out to the canvas's edges. Stars, puddles and raindrops scale with the area, so a bigger city isn't emptier. Agents keep the street's own coordinates; only drawing, clicks and the popover's anchor are shifted.
- **The scale is the largest at which the whole street fits,** never below 1 while the width allows it, so it is no longer only whole numbers. Narrower than the street, the city shrinks to the width, as before.
- **Pixels stay sharp and even.** Each frame is drawn at the city's own size, then copied up pixel for pixel by the next whole number of device pixels, up to 6, onto the visible canvas; at 1 it is drawn there directly. CSS then shrinks that image smoothly to the exact size. Past 6, as on a large 5K window, CSS has to enlarge it, and then keeps pixels hard-edged instead of blurring them.
- **It follows the space,** through a ResizeObserver on the city, the window's resize, and a change of pixel density when the window moves to another display. The canvas is repainted only when its size in its own pixels, or the copy-up factor, changes, and its canvases are resized rather than made again. The background skyline and puddles grow outward from the street in a fixed order, and raindrops already falling stay, so resizing never reshuffles the scenery. Agents on their way out head for the new edge.

## Consequences

- The visible canvas holds at least as many pixels as the screen area it covers, and up to about four times as many just past a whole-number scale, since the copy-up rounds up: roughly 15–20 MB of canvas memory for a large Retina window, against under 1 MB for a 480×270 canvas. The copy-up adds one image copy per frame, which the GPU does. The frame rate, the pausing and the static layer of ADR 0024 are unchanged.
- The other scene the person wants, a top-down HQ room, has to grow the same way.
