# Rule — the manual sell always wins

**Vender agora** on the dashboard beats every automatic rule, in every mode.

- It is accepted while a take-profit is being evaluated, and whichever
  fires first wins; the other finds the position already closing.
- It is accepted while paused.
- In live mode it clicks **Venda rápida 100%** on the coin's page; in paper
  mode it closes the simulated position at the last feed price.
- If the browser is not on the coin's page, the bot navigates there first.
  A manual sell that cannot find the panel is reported on the dashboard, and
  the position stays marked as open — never silently closed.

The same goes for **Pausar**: it stops new entries at once, and never stops
an exit.
