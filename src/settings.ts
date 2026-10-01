// The live settings. Nothing that governs money is a constant: every rule
// lives here, is editable from the dashboard while the bot runs, and 0 turns
// a rule off instead of making it fire.
import { isValidTimeZone } from './clock.ts';
import type { Store } from './store.ts';

export interface SettingsValues {
  MODE: 'paper' | 'live';
  STRATEGY: 'copy' | 'verified';
  MIN_TARGET_BUY_USD: number;
  STAKE_PCT: number;
  TAKE_PROFIT_PCT: number;
  EXIT_MODE: 'tp' | 'trailing';
  TRAIL_PCT: number;
  STOP_LOSS_PCT: number;
  MAX_HOLD_MIN: number;
  EXIT_ON_TARGET_SELL: boolean;
  SKIP_CREATOR_BUYS: boolean;
  MAX_SIGNAL_AGE_SEC: number;
  ENTRIES_PER_COIN_PER_DAY: number;
  ALLOWED_CHAINS: 'all' | 'solana';
  ALLOWED_PROGRAMS: 'all' | 'pump';
  VERIFIED_POLL_SEC: number;
  VERIFIED_FRESH_SEC: number;
  VERIFIED_MAX_NEW_PER_READ: number;
  VERIFIED_PRICE_WAIT_SEC: number;
  VERIFIED_MAX_COIN_AGE_H: number;
  VERIFIED_MAX_MC_USD: number;
  LAB_GATE: boolean;
  LAB_DAYS: number;
  LAB_MIN_TRADES: number;
  LAB_MAX_PER_SOURCE: number;
  LAB_EVERY_H: number;
  BANK_BASE_USD: number;
  SWEEPS_ENABLED: boolean;
  SWEEP_CEILING_USD: number;
  SWEEP_ON_DAY_CHANGE: boolean;
  PHANTOM_ADDRESS: string;
  NAV_MODE: 'direct' | 'profile';
  VERIFY_ON_PROFILE: boolean;
  PAPER_USES_BROWSER: boolean;
  PAPER_IMPACT_PCT: number;
  PAPER_ENTRY_DELAY_SEC: number;
  PAPER_EXIT_DELAY_SEC: number;
  CONFIRM_TIMEOUT_SEC: number;
  CHROME_PATH: string;
  FEED_MODE: 'processed' | 'lite';
  EVM_FEED_ENABLED: boolean;
  TRACK_SIZE: number;
  TRACK_PERIOD: 'daily' | 'weekly' | 'monthly';
  TRACK_SORT: 'combined' | 'realized' | 'unrealized';
  TRIAGE_ENABLED: boolean;
  TRIAGE_KEEP: number;
  TRIAGE_MAX_CREATED_COINS: number;
  TRIAGE_MODEL: string;
  TRIAGE_EFFORT: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  TIMEZONE: string;
  MY_WALLET_SOL: string;
  MY_WALLET_EVM: string;
}

export type SettingKey = keyof SettingsValues;

export const DEFAULTS: SettingsValues = {
  MODE: 'paper',
  STRATEGY: 'copy',
  MIN_TARGET_BUY_USD: 50,
  // A quarter of the bank per trade. All-in turned every signal set with a
  // positive average into a loss in the 2026-10-01 backtest: one −60% trade
  // wipes out several wins. See "The first four days, replayed".
  STAKE_PCT: 25,
  // The exits that held up best across every signal set in that backtest:
  // arm the trailing at +40%, give back 20% of the stake from the peak, stop
  // at −20%. Arming at +5% sold winners for less than the 4.5% round trip
  // costs, and a 10% stop was hit by noise.
  TAKE_PROFIT_PCT: 40,
  EXIT_MODE: 'trailing',
  TRAIL_PCT: 20,
  STOP_LOSS_PCT: 20,
  MAX_HOLD_MIN: 0,
  EXIT_ON_TARGET_SELL: false,
  SKIP_CREATOR_BUYS: true,
  MAX_SIGNAL_AGE_SEC: 30,
  ENTRIES_PER_COIN_PER_DAY: 1,
  ALLOWED_CHAINS: 'all',
  ALLOWED_PROGRAMS: 'all',
  // The site itself reads the list every 60 s; every 10 s costs 6 of the 60
  // requests a minute pump.fun allows.
  VERIFIED_POLL_SEC: 10,
  VERIFIED_FRESH_SEC: 120,
  VERIFIED_MAX_NEW_PER_READ: 3,
  VERIFIED_PRICE_WAIT_SEC: 30,
  VERIFIED_MAX_COIN_AGE_H: 0,
  VERIFIED_MAX_MC_USD: 0,
  // Nothing trades until it has proven itself in the lab: on 2026-10-01 no
  // source I watched had, and copying them lost at every speed I replayed.
  LAB_GATE: true,
  LAB_DAYS: 3,
  LAB_MIN_TRADES: 20,
  LAB_MAX_PER_SOURCE: 30,
  LAB_EVERY_H: 6,
  BANK_BASE_USD: 100,
  SWEEPS_ENABLED: true,
  SWEEP_CEILING_USD: 800,
  SWEEP_ON_DAY_CHANGE: true,
  PHANTOM_ADDRESS: '',
  NAV_MODE: 'direct',
  VERIFY_ON_PROFILE: false,
  PAPER_USES_BROWSER: true,
  PAPER_IMPACT_PCT: 1,
  // What a live trade takes from the decision to the fill, measured on the
  // real panel: navigation, MAX or the amount, the click, the confirmation.
  PAPER_ENTRY_DELAY_SEC: 4,
  PAPER_EXIT_DELAY_SEC: 2,
  CONFIRM_TIMEOUT_SEC: 60,
  CHROME_PATH: '',
  FEED_MODE: 'processed',
  EVM_FEED_ENABLED: true,
  TRACK_SIZE: 40,
  TRACK_PERIOD: 'daily',
  TRACK_SORT: 'combined',
  TRIAGE_ENABLED: false,
  TRIAGE_KEEP: 20,
  TRIAGE_MAX_CREATED_COINS: 20,
  TRIAGE_MODEL: 'claude-opus-5-5',
  TRIAGE_EFFORT: 'max',
  TIMEZONE: 'America/Sao_Paulo',
  MY_WALLET_SOL: '',
  MY_WALLET_EVM: '',
};

export type Group = 'estrategia' | 'selo' | 'lab' | 'banca' | 'execucao' | 'alvos' | 'feed' | 'triagem' | 'sistema';

export const GROUPS: Record<Group, string> = {
  estrategia: 'Estratégia',
  selo: 'Selo verde (moedas verificadas)',
  lab: 'Laboratório',
  banca: 'Banca e resgates',
  execucao: 'Execução',
  alvos: 'Alvos',
  feed: 'Feed em tempo real',
  triagem: 'Triagem com Claude',
  sistema: 'Sistema',
};

export interface FieldDef {
  key: SettingKey;
  group: Group;
  label: string;
  help: string;
  type: 'number' | 'boolean' | 'string' | 'enum';
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
  suggestions?: { value: string; label: string }[];
  // 0 turns the rule off; the dashboard says so next to the field.
  zeroOff?: boolean;
  // Only changed through its own guarded path, never by a plain patch.
  guarded?: boolean;
}

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const MODEL_NAME = /^[a-z0-9][a-z0-9.\-_[\]]{1,80}$/i;

export const FIELDS: FieldDef[] = [
  { key: 'MODE', group: 'estrategia', type: 'enum', guarded: true, label: 'Modo', help: 'Papel roda tudo e para antes do clique de compra/venda. Real clica de verdade.', options: [{ value: 'paper', label: 'Papel' }, { value: 'live', label: 'Real' }] },
  { key: 'STRATEGY', group: 'estrategia', type: 'enum', label: 'Entrada', help: 'Copytrade: compro quando um alvo compra. Selo verde: não copio carteira nenhuma — compro a moeda assim que o pump.fun a coloca na lista de verificadas (o selo verde ao lado do nome). All-in, saídas, stops e banca são os mesmos nas duas.', options: [{ value: 'copy', label: 'Copytrade (compras dos alvos)' }, { value: 'verified', label: 'Selo verde (moedas recém-verificadas)' }] },
  { key: 'MIN_TARGET_BUY_USD', group: 'estrategia', type: 'number', min: 0, max: 1_000_000, step: 5, zeroOff: true, label: 'Compra mínima do alvo (US$)', help: 'Só copio compras do alvo a partir deste valor. 0 = qualquer valor.' },
  { key: 'STAKE_PCT', group: 'estrategia', type: 'number', min: 1, max: 100, step: 1, label: 'Quanto entra por operação (% da banca)', help: 'A parte do saldo que cada entrada usa. 100 = tudo (o MAX do site). Apostar tudo transformou em prejuízo até os sinais com média positiva no teste de 01/10: uma perda de −60% apaga várias vitórias.' },
  { key: 'EXIT_MODE', group: 'estrategia', type: 'enum', label: 'Saída no lucro', help: 'Stop win: vendo 100% ao atingir o take profit. Trailing: atingir o take profit não vende — arma o trailing, que segue o pico.', options: [{ value: 'tp', label: 'Stop win' }, { value: 'trailing', label: 'Trailing stop' }] },
  { key: 'TAKE_PROFIT_PCT', group: 'estrategia', type: 'number', min: 0, max: 10_000, step: 0.5, zeroOff: true, label: 'Take profit (%)', help: 'Stop win: vendo 100% quando o valor passa o custo nesta porcentagem. Trailing: é o lucro que arma o trailing (0 = armado desde a entrada).' },
  { key: 'TRAIL_PCT', group: 'estrategia', type: 'number', min: 0, max: 1000, step: 0.5, zeroOff: true, label: 'Distância do trailing (% do aporte)', help: 'Medida em dólares sobre o valor investido, não sobre o pico: com US$ 100 e 10%, vendo quando o valor cai US$ 10 a partir do pico — de 1.000 para 990. 0 = sem trailing.' },
  { key: 'STOP_LOSS_PCT', group: 'estrategia', type: 'number', min: 0, max: 100, step: 0.5, zeroOff: true, label: 'Stop loss (%)', help: 'Vendo 100% se o valor cair esta porcentagem abaixo do custo, nos dois modos. 0 = desligado.' },
  { key: 'MAX_HOLD_MIN', group: 'estrategia', type: 'number', min: 0, max: 100_000, step: 1, zeroOff: true, label: 'Tempo máximo na posição (min)', help: 'Vendo 100% depois deste tempo. 0 = desligado.' },
  { key: 'EXIT_ON_TARGET_SELL', group: 'estrategia', type: 'boolean', label: 'Sair quando o alvo vender', help: 'Se o alvo que eu copiei vender a mesma moeda, vendo 100% também.' },
  { key: 'SKIP_CREATOR_BUYS', group: 'estrategia', type: 'boolean', label: 'Ignorar compra de lançamento', help: 'Não copio a compra feita no mesmo segundo em que a moeda nasceu, nem a do criador declarado: é a compra do dev, que costuma vender em segundos em cima de quem copia — mesmo quando esconde o criador atrás de outra carteira.' },
  { key: 'MAX_SIGNAL_AGE_SEC', group: 'estrategia', type: 'number', min: 0, max: 3600, step: 1, zeroOff: true, label: 'Idade máxima do sinal (s)', help: 'Não entro em compra do alvo mais velha que isto. 0 = sem limite.' },
  { key: 'ENTRIES_PER_COIN_PER_DAY', group: 'estrategia', type: 'number', min: 0, max: 100, step: 1, zeroOff: true, label: 'Entradas por moeda por dia', help: 'Scalper: 1 entrada por moeda no dia (dia de São Paulo). 0 = sem limite.' },
  { key: 'ALLOWED_CHAINS', group: 'estrategia', type: 'enum', label: 'Redes', help: 'O pump.fun troca entre redes; posso ficar só em Solana. Vale para as duas entradas.', options: [{ value: 'all', label: 'Todas' }, { value: 'solana', label: 'Só Solana' }] },
  { key: 'ALLOWED_PROGRAMS', group: 'estrategia', type: 'enum', label: 'Moedas', help: 'Todas as moedas negociáveis no pump.fun, ou só as lançadas no próprio pump (curva e PumpSwap). Vale para as duas entradas.', options: [{ value: 'all', label: 'Todas' }, { value: 'pump', label: 'Só pump.fun' }] },

  { key: 'VERIFIED_POLL_SEC', group: 'selo', type: 'number', min: 0, max: 3600, step: 1, zeroOff: true, label: 'Ler a lista a cada (s)', help: 'Leio a lista de verificadas do pump.fun neste intervalo, nas duas entradas: no copytrade só registro as moedas que ganham o selo, no selo verde eu compro. Mínimo 3 s. 0 = não leio.' },
  { key: 'VERIFIED_FRESH_SEC', group: 'selo', type: 'number', min: 0, max: 86_400, step: 10, zeroOff: true, label: 'Leitura anterior de no máximo (s)', help: 'A lista não diz quando cada moeda entrou. Uma moeda nova entre duas leituras próximas acabou de ganhar o selo; depois de um intervalo maior (bot parado, internet fora) ela pode estar lá há horas, então registro sem comprar. 0 = compro mesmo assim.' },
  { key: 'VERIFIED_MAX_NEW_PER_READ', group: 'selo', type: 'number', min: 0, max: 1000, step: 1, zeroOff: true, label: 'Máximo de moedas novas numa leitura', help: 'Mais que isto de uma vez é a lista sendo reorganizada, não moedas ganhando o selo: registro e não compro nenhuma. 0 = sem limite.' },
  { key: 'VERIFIED_PRICE_WAIT_SEC', group: 'selo', type: 'number', min: 1, max: 600, step: 1, label: 'Espera por um preço no feed (s)', help: 'Só entro depois de ver a moeda negociar no feed do pump.fun: é ele que dá o preço para o trailing e os stops. Sem negociação neste tempo, não compro — o feed não cobre todas as moedas com selo (a HOOKED, por exemplo).' },
  { key: 'VERIFIED_MAX_COIN_AGE_H', group: 'selo', type: 'number', min: 0, max: 1_000_000, step: 1, zeroOff: true, label: 'Idade máxima da moeda (h)', help: 'Só compro moedas criadas há no máximo estas horas; o pump.fun também dá o selo a tokens antigos. 0 = qualquer idade.' },
  { key: 'VERIFIED_MAX_MC_USD', group: 'selo', type: 'number', min: 0, max: 10_000_000_000_000, step: 1000, zeroOff: true, label: 'Market cap máximo (US$)', help: 'Não compro acima deste market cap no momento do selo. 0 = sem limite.' },

  { key: 'LAB_GATE', group: 'lab', type: 'boolean', label: 'Só operar o que o laboratório aprovou', help: 'Ligado, o bot só entra em sinais de uma fonte (carteira ou selo verde) que, refeita nos candles de 1 s com atrasos, taxas e impacto reais, fez a banca crescer nos últimos dias. Desligado, entra em tudo que passa pelos filtros — o que perdeu dinheiro em todos os testes de 01/10.' },
  { key: 'LAB_DAYS', group: 'lab', type: 'number', min: 1, max: 7, step: 1, label: 'Dias refeitos', help: 'Quantos dias de sinais o laboratório refaz. O pump.fun guarda candles de 1 s por 7 dias.' },
  { key: 'LAB_MIN_TRADES', group: 'lab', type: 'number', min: 1, max: 1000, step: 1, label: 'Mínimo de sinais para aprovar', help: 'Uma fonte com menos sinais refeitos que isto não é aprovada, por melhor que pareça: poucas operações provam pouco.' },
  { key: 'LAB_MAX_PER_SOURCE', group: 'lab', type: 'number', min: 0, max: 1000, step: 1, zeroOff: true, label: 'Sinais mais recentes por fonte', help: 'O laboratório refaz só as compras mais recentes de cada carteira, até este número: bastam para o veredito e cabem no limite de consultas do pump.fun. 0 = todas.' },
  { key: 'LAB_EVERY_H', group: 'lab', type: 'number', min: 0, max: 168, step: 1, zeroOff: true, label: 'Rodar a cada (h)', help: 'O laboratório roda sozinho neste intervalo (e pelo botão no painel). 0 = só pelo botão.' },

  { key: 'BANK_BASE_USD', group: 'banca', type: 'number', min: 0, max: 1_000_000, step: 10, label: 'Base (US$)', help: 'O que fica na carteira do pump.fun depois de um resgate. Em papel, é também o saldo inicial.' },
  { key: 'SWEEPS_ENABLED', group: 'banca', type: 'boolean', label: 'Resgates ligados', help: 'Desligado, nada é resgatado nem pelo teto nem pela virada do dia.' },
  { key: 'SWEEP_CEILING_USD', group: 'banca', type: 'number', min: 0, max: 10_000_000, step: 10, zeroOff: true, label: 'Teto (US$)', help: 'Parado e com saldo ≥ teto, resgato tudo acima da base. 0 = sem teto.' },
  { key: 'SWEEP_ON_DAY_CHANGE', group: 'banca', type: 'boolean', label: 'Resgatar na virada do dia', help: 'À meia-noite de São Paulo, resgato o excedente acima da base mesmo sem atingir o teto.' },
  { key: 'PHANTOM_ADDRESS', group: 'banca', type: 'string', label: 'Carteira Phantom', help: 'Endereço de destino dos resgates. Por enquanto os resgates são simulados.' },

  { key: 'NAV_MODE', group: 'execucao', type: 'enum', label: 'Como abrir a moeda', help: 'Direto pelo endereço (mais rápido) ou pelo perfil do alvo → Aberto → Recente.', options: [{ value: 'direct', label: 'Direto' }, { value: 'profile', label: 'Pelo perfil do alvo' }] },
  { key: 'VERIFY_ON_PROFILE', group: 'execucao', type: 'boolean', label: 'Conferir no perfil do alvo', help: 'Antes de comprar, confiro na Atividade do alvo que foi COMPRA. Cuidado: a Atividade do pump.fun mostra as compras BuyV2 como transferência, então isto recusa compras reais. Deixe desligado; o feed já distingue compra de transferência.' },
  { key: 'PAPER_USES_BROWSER', group: 'execucao', type: 'boolean', label: 'Papel usa o navegador', help: 'Em papel, abro a moeda e aperto MAX de verdade, parando antes de comprar.' },
  { key: 'PAPER_IMPACT_PCT', group: 'execucao', type: 'number', min: 0, max: 50, step: 0.1, label: 'Impacto simulado no papel (%)', help: 'Quanto a minha própria ordem mexe no preço, na entrada e na saída simuladas.' },
  { key: 'PAPER_ENTRY_DELAY_SEC', group: 'execucao', type: 'number', min: 0, max: 60, step: 0.5, label: 'Atraso simulado na compra (s)', help: 'No papel, a compra é precificada pela primeira negociação depois deste tempo — o que o modo real leva para abrir a moeda, preencher o valor, clicar e confirmar.' },
  { key: 'PAPER_EXIT_DELAY_SEC', group: 'execucao', type: 'number', min: 0, max: 60, step: 0.5, label: 'Atraso simulado na venda (s)', help: 'No papel, a venda é precificada pela primeira negociação depois deste tempo — o clique na venda rápida e a confirmação.' },
  { key: 'CONFIRM_TIMEOUT_SEC', group: 'execucao', type: 'number', min: 5, max: 600, step: 1, label: 'Espera pela confirmação (s)', help: 'Quanto espero a minha compra/venda aparecer no feed ou no aviso do site.' },
  { key: 'CHROME_PATH', group: 'execucao', type: 'string', label: 'Caminho do Chrome', help: 'Vazio = encontro sozinho.' },

  { key: 'FEED_MODE', group: 'feed', type: 'enum', label: 'Feed Solana', help: 'Completo: ~1 MB/s, vê tudo. Leve: 5x menos banda, mas perde ~16% das negociações.', options: [{ value: 'processed', label: 'Completo' }, { value: 'lite', label: 'Leve (perde negociações)' }] },
  { key: 'EVM_FEED_ENABLED', group: 'feed', type: 'boolean', label: 'Feed EVM', help: 'Vejo também as compras dos alvos em Ethereum, Base, BSC, Robinhood e as outras redes EVM do pump.fun.' },

  { key: 'TRACK_SIZE', group: 'alvos', type: 'number', min: 1, max: 100, step: 1, label: 'Top N', help: 'Quantas carteiras do ranking eu fixo ao rastrear. O ranking do pump.fun devolve no máximo 100.' },
  { key: 'TRACK_PERIOD', group: 'alvos', type: 'enum', label: 'Período do ranking', help: 'O mesmo seletor do site.', options: [{ value: 'daily', label: '1D' }, { value: 'weekly', label: '1W' }, { value: 'monthly', label: '1M' }] },
  { key: 'TRACK_SORT', group: 'alvos', type: 'enum', label: 'Ordenação', help: 'Combinado é o "Lucro" do site; realizado ignora posições ainda abertas.', options: [{ value: 'combined', label: 'Combinado' }, { value: 'realized', label: 'Realizado' }, { value: 'unrealized', label: 'Não realizado' }] },

  { key: 'TRIAGE_ENABLED', group: 'triagem', type: 'boolean', label: 'Triagem ligada', help: 'Ligada, a triagem roda sozinha logo depois de cada "Rastrear e fixar", sem pedir confirmação. Desligada, só roda quando eu clico em "Rodar triagem agora".' },
  { key: 'TRIAGE_KEEP', group: 'triagem', type: 'number', min: 1, max: 100, step: 1, label: 'Quantos manter', help: 'O máximo que a triagem mantém — um teto, não uma cota. Se só 7 valerem a pena, ficam 7; se nenhuma valer, a lista atual não muda.' },
  { key: 'TRIAGE_MAX_CREATED_COINS', group: 'triagem', type: 'number', min: 0, max: 100_000, step: 1, zeroOff: true, label: 'Descartar quem criou ao menos N moedas', help: 'Regra antes do agente: carteira que lança moedas sai da lista, por melhor que pareça. O Gladey tinha criado 12.482. 0 = regra desligada.' },
  { key: 'TRIAGE_MODEL', group: 'triagem', type: 'string', label: 'Modelo', help: 'Qualquer modelo aceito pelo claude --model.', suggestions: [
    { value: 'claude-opus-5-5', label: 'Opus 5.5' },
    { value: 'claude-fable-5-1', label: 'Fable 5.1' },
    { value: 'claude-sonnet-5', label: 'Sonnet 5' },
    { value: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5' },
    { value: 'opus', label: 'opus (último)' },
    { value: 'fable', label: 'fable (último)' },
    { value: 'sonnet', label: 'sonnet (último)' },
    { value: 'haiku', label: 'haiku (último)' },
  ] },
  { key: 'TRIAGE_EFFORT', group: 'triagem', type: 'enum', label: 'Effort', help: 'O --effort do claude.', options: ['low', 'medium', 'high', 'xhigh', 'max'].map((v) => ({ value: v, label: v })) },

  { key: 'TIMEZONE', group: 'sistema', type: 'string', label: 'Fuso do dia de operação', help: 'Define quando vira o dia para a regra de 1 entrada por moeda e para o resgate.' },
  { key: 'MY_WALLET_SOL', group: 'sistema', type: 'string', label: 'Minha carteira (Solana)', help: 'Detectada pelo login no navegador do bot. Serve para confirmar as minhas compras no feed.' },
  { key: 'MY_WALLET_EVM', group: 'sistema', type: 'string', label: 'Minha carteira (EVM)', help: 'Resolvida pelo pump.fun a partir da minha carteira Solana.' },
];

const FIELD_BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));

export class SettingsError extends Error {}

// I validate everything that comes from the dashboard; the message is in
// Portuguese because it is shown to me there.
export function validate(key: string, raw: unknown): SettingsValues[SettingKey] {
  const field = FIELD_BY_KEY.get(key as SettingKey);
  if (!field) throw new SettingsError(`Configuração desconhecida: ${key}`);
  switch (field.type) {
    case 'number': {
      const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw new SettingsError(`${field.label}: precisa ser um número`);
      if (field.min !== undefined && n < field.min) throw new SettingsError(`${field.label}: mínimo ${field.min}`);
      if (field.max !== undefined && n > field.max) throw new SettingsError(`${field.label}: máximo ${field.max}`);
      if ((field.key === 'TRACK_SIZE' || field.key === 'TRIAGE_KEEP' || field.key === 'ENTRIES_PER_COIN_PER_DAY' || field.key === 'VERIFIED_MAX_NEW_PER_READ' || field.key === 'LAB_DAYS' || field.key === 'LAB_MIN_TRADES' || field.key === 'LAB_MAX_PER_SOURCE') && !Number.isInteger(n)) {
        throw new SettingsError(`${field.label}: precisa ser inteiro`);
      }
      // 0 is off, but a read every second or two would eat the whole budget.
      if (field.key === 'VERIFIED_POLL_SEC' && n > 0 && n < 3) throw new SettingsError(`${field.label}: mínimo 3 s (ou 0 para não ler)`);
      return n;
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return raw;
      if (raw === 'true' || raw === 1) return true;
      if (raw === 'false' || raw === 0) return false;
      throw new SettingsError(`${field.label}: precisa ser sim ou não`);
    }
    case 'enum': {
      const v = String(raw);
      if (!field.options?.some((o) => o.value === v)) throw new SettingsError(`${field.label}: valor inválido (${v})`);
      return v as SettingsValues[SettingKey];
    }
    case 'string': {
      if (typeof raw !== 'string') throw new SettingsError(`${field.label}: precisa ser texto`);
      const v = raw.trim();
      if (v.length > 500) throw new SettingsError(`${field.label}: longo demais`);
      if (field.key === 'TIMEZONE' && !isValidTimeZone(v)) throw new SettingsError(`Fuso desconhecido: ${v}`);
      if ((field.key === 'PHANTOM_ADDRESS' || field.key === 'MY_WALLET_SOL') && v !== '' && !SOLANA_ADDRESS.test(v)) {
        throw new SettingsError(`${field.label}: não parece um endereço Solana`);
      }
      if (field.key === 'MY_WALLET_EVM' && v !== '' && !EVM_ADDRESS.test(v)) throw new SettingsError(`${field.label}: não parece um endereço EVM`);
      if (field.key === 'TRIAGE_MODEL' && !MODEL_NAME.test(v)) throw new SettingsError(`${field.label}: nome de modelo inválido`);
      return v;
    }
  }
}

export class Settings {
  private readonly store: Store;
  private values: SettingsValues;
  private readonly listeners = new Set<(changed: Partial<SettingsValues>) => void>();

  constructor(store: Store) {
    this.store = store;
    this.values = { ...DEFAULTS };
    for (const row of store.all<{ key: string; value: string }>('select key, value from settings')) {
      if (!FIELD_BY_KEY.has(row.key as SettingKey)) continue;
      try {
        (this.values as unknown as Record<string, unknown>)[row.key] = validate(row.key, JSON.parse(row.value));
      } catch {
        // A stored value that no longer validates falls back to the default
        // instead of stopping the bot.
      }
    }
  }

  get<K extends SettingKey>(key: K): SettingsValues[K] {
    return this.values[key];
  }

  all(): SettingsValues {
    return { ...this.values };
  }

  onChange(fn: (changed: Partial<SettingsValues>) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // A patch is all or nothing: one invalid field and nothing is saved.
  patch(input: Record<string, unknown>, now: number = Date.now()): Partial<SettingsValues> {
    const clean: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(input)) {
      const field = FIELD_BY_KEY.get(key as SettingKey);
      if (field?.guarded) throw new SettingsError(`${field.label} só muda pelo botão próprio`);
      clean[key] = validate(key, raw);
    }
    return this.write(clean, now);
  }

  // Going live is the one change I want to confirm on purpose.
  setMode(mode: 'paper' | 'live', confirmed: boolean, now: number = Date.now()): void {
    if (mode === 'live' && !confirmed) throw new SettingsError('Para ligar o modo real é preciso confirmar');
    this.write({ MODE: validate('MODE', mode) }, now);
  }

  private write(clean: Record<string, unknown>, now: number): Partial<SettingsValues> {
    const changed: Record<string, unknown> = {};
    this.store.tx(() => {
      for (const [key, value] of Object.entries(clean)) {
        this.store.run(
          'insert into settings (key, value, updated_at) values (?, ?, ?) on conflict(key) do update set value = excluded.value, updated_at = excluded.updated_at',
          key,
          JSON.stringify(value),
          now,
        );
        if ((this.values as unknown as Record<string, unknown>)[key] !== value) changed[key] = value;
        (this.values as unknown as Record<string, unknown>)[key] = value;
      }
    });
    if (Object.keys(changed).length) for (const fn of this.listeners) fn(changed as Partial<SettingsValues>);
    return changed as Partial<SettingsValues>;
  }
}
