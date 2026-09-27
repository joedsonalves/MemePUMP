---
tags: [prompt]
date: 2026-09-27
---

# Prompt v3 — acceptance and guard-rails

Round 3 adds what makes [[Prompt v2 - ambiguities resolved]] checkable: the
defaults, the guard-rails and the acceptance criteria. This is the version
that was executed. Kept in Portuguese.

> **MemePUMP — copy-trader 100% agressivo no pump.fun, local no Windows.**
>
> 1. **Alvos.** "Rastrear top N" lê o ranking Principais traders (N 1–100,
>    padrão 40; período 1D/1W/1M; ordenação combinado/realizado/não
>    realizado). A lista é fixada no banco e sobrevive a fechar o app e a
>    reiniciar o PC. Cada rastreio vira um snapshot. Alvos podem ser pausados
>    e removidos. O endereço EVM de cada alvo é resolvido uma vez.
> 2. **Vigilância.** Feed NATS do pump.fun (`unifiedTradeEvent.processed.>` e
>    `multichain.trade.>`), credenciais lidas da própria página a cada
>    início. Só compra de alvo ≥ US$ 50 é sinal; transferência nunca. Todo
>    sinal é gravado; todo sinal não copiado leva o motivo. Checagem no perfil
>    do alvo é opcional.
> 3. **Entrada.** Portões: rodando, não pausado, alvo ativo, sem posição,
>    moeda não operada hoje, sinal com ≤ 30 s. Navegação direta (padrão) ou
>    pelo perfil. Compra → MAX → só clica se o botão disser `Buy …`.
>    Confirmação pela minha própria compra no feed. Latência medida por etapa.
> 4. **Saída.** Preço a cada negociação da moeda no feed. Valor ≥ custo ×
>    1,10 → Venda rápida 100%. Stop e tempo máximo existem com 0 = desligado.
>    "Vender agora" sempre vence. Opcional: sair quando o alvo vender.
> 5. **Banca.** Base US$ 100, teto US$ 800, configuráveis e desligáveis.
>    Parado e ≥ teto: varre tudo acima da base. Virada do dia em São Paulo:
>    varre o excedente. Simulado, com saldo Phantom simulado e botão
>    "Resgatar (simulado)".
> 6. **Modos.** Papel por padrão (roda tudo, para antes do clique de
>    compra/venda, preenche pelo preço do feed + taxa observada). Real só com
>    clique e confirmação. Pausar para entradas, nunca saídas.
> 7. **Triagem (opcional).** Claude Code local, modelo e effort escolhíveis,
>    fica com os K (padrão 20) mais promissores e ativos do top N, com as
>    razões gravadas.
> 8. **Painel** em pt-BR em `127.0.0.1:8800`, tema claro/escuro com sol e
>    lua: cabeçalho, banca, posição, alvos, sinais, operações, configurações,
>    saúde.
> 9. **Entregáveis.** PRD.md, cofre Obsidian, CLAUDE.md, código com testes
>    offline, `start.bat` que recusa duplicata. Cada micro mudança é branch →
>    commit → PR → merge, sem trailers, em primeira pessoa; repositório
>    privado; nenhuma chave privada no código.
>
> **Aceite:** top 40 fixado sobrevive a reiniciar; compra de alvo ≥ US$ 50
> aparece em Sinais em ≤ 3 s do bloco; recebimento nunca vira sinal; em
> papel, o sinal abre a moeda, aperta MAX e o TP fecha a +10%; segunda
> entrada na mesma moeda no dia é recusada com motivo; varredura deixa
> exatamente a base; tema lembra a escolha; testes rodam offline.
