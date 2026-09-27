---
tags: [prompt]
date: 2026-09-27
---

# Prompt v2 — ambiguities resolved

Round 1 turned [[Prompt v1 - as I wrote it]] into blocks (targets →
surveillance → entry → exit → bankroll → dashboard → deliverables). Round 2,
below, answers every open question with what was measured on the live site
the same day. Kept in Portuguese.

| Pergunta aberta na v1 | Resposta medida |
|---|---|
| O que é o "top 40" do meu perfil? | O ranking **Principais traders** da barra lateral, servido por `pnl-leaderboard` (1D/1W/1M × combinado/realizado/não realizado, até 100) |
| Dá para ver as negociações de segundo em segundo, grátis, de todas? | Sim: o feed NATS do próprio pump.fun, Solana + EVM, ~1,7 s depois do bloco — [[The realtime feed, measured]]. A triagem por IA vira opcional |
| Como não confundir transferência com compra? | Só evento de *trade* tipo buy. O meu alvo de exemplo tinha em "Aberto → Recente" uma moeda que **recebeu** — [[The open positions list shows gifts as buys]] |
| Preciso mesmo passar pelo perfil? | Não: com o mint em mãos, abro a moeda direto. O caminho pelo perfil vira modo opcional |
| Cross-chain? | Cada alvo tem um endereço EVM único em todas as redes EVM do pump.fun; escuto também `multichain.trade.>` |
| Quando "vira o dia"? | Meia-noite de São Paulo |
| A varredura para a Phantom é real? | Simulada, com botão de resgate, até provar o fluxo |

## Prompt v2

> Construa o MemePUMP: fixe o top N (padrão 40) do ranking Principais traders
> do pump.fun numa lista persistida; escute o feed de negociações do próprio
> pump.fun (Solana + EVM) e trate como sinal apenas uma **compra** de um alvo
> de pelo menos US$ 50; abra a moeda (direto, ou pelo perfil → Aberto →
> Recente), **Compra → MAX → Buy**; acompanhe o preço pelo mesmo feed e venda
> tudo com **Venda rápida 100%** a +10%; uma posição por vez, uma entrada por
> moeda por dia (dia de São Paulo); base US$ 100 e teto US$ 800 com varredura
> simulada para a Phantom; triagem por Claude opcional com modelo e effort
> escolhíveis; painel claro/escuro com sol e lua.
