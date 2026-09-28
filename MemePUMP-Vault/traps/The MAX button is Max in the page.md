---
tags: [trap, browser, selectors]
date: 2026-09-28
---

# Trap — the MAX button is "Max" in the page

**Cost:** the first paper entry rehearsed without MAX. In live, the bot
would have refused every buy with "Não achei o botão MAX".

On screen the button reads **MAX**. In the DOM it is:

```html
<button class="… uppercase tracking-wide …">Max</button>
```

A CSS class upper-cases it. Playwright's accessible name — and any
text-content match — sees **"Max"**, so `getByRole('button', { name: 'MAX',
exact: true })` found nothing, while my own DOM dump (which used
`innerText`, the rendered text) said "MAX" and made it look like the
selector should work. The two disagreed because one reads the page's text
and the other reads what CSS draws.

**Rules:**

- Match MAX without regard to case: `/^m[aá]x$/i` (the cross-chain panel says
  "Máx" in Portuguese — see [[The cross-chain panel speaks the site's language]]).
- Judge labels on `textContent`, never `innerText`: a stylesheet must never
  change a decision.
- When a selector "should" match, compare `innerText` and `textContent`
  before blaming timing.

Found in the first minute of the first paper run, 2026-09-28 10:02.
