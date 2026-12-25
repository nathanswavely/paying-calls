# Paying Calls has its own look, kept in its own repo

## Status

accepted (2026-12-25). A deliberate exception to swavely-lol ADR-0004, which gives the
Hub and every Tool one look.

## Decision

Paying Calls installs the kit like every Tool and keeps its shell (cog, way home, theme,
sign-out), but does not use the `lol` skin or the textile finish. Its own stylesheet sets
paper-and-ink tokens over Liquid Textile and an **engraved** finish for the components:
no shadow, weave, pill or ornament; one hairline rule; one face (Baskerville), sentence
case; the main action a solid block of ink. The calling **Card** is the only flourish.
Liquid Textile and the kit are not changed.

## Context

The Tool is themed on Regency calling. Recolouring the textile finish still read as a
modern app (sewn shadows, frosted chips), and a first engraved pass with double rules,
lozenges, spaced capitals and an italic display face read as pastiche. The plain version
is what was accepted, on a mockup (Nathan, 2026-12-25).

## Considered Options

**The `lol` skin, with the theme carried by wording alone.** Keeps ADR-0004 whole.
Declined: the period feel was the point of the Tool.

**A `regency` skin and an `engraved` finish in Liquid Textile and the kit.** The system
allows it (a skin is tokens, a finish is a material; print is already there). Declined
for now: one Tool wants it. Move it upstream when a second does, and amend ADR-0004 then.

## Consequences

- Moving from the Hub into Paying Calls changes the page's look, not just its content.
  The shell staying the same is what keeps it one place.
- A kit upgrade that changes Liquid Textile's components can break the engraved rules;
  this repo's own check has to catch it.
