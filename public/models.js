// Ready scripts to start from. Nothing is saved until the student clicks "Salvar roteiro".
const LISTS = {
  'Vender site': {
    first: 'Olá! Encontrei a {empresa} no Google e {problema}. Eu faço sites para negócios como o de vocês. Posso te mostrar um exemplo?\n\nSe não quiser receber mensagens, responda PARAR.',
    rules: [
      { words: 'sim, pode, quero, manda, mostra', reply: 'Ótimo! Posso te mandar um exemplo hoje. Qual é o principal serviço que vocês querem destacar?', label: 'Interessado' },
      { words: 'quanto, preço, valor, custa', reply: 'Depende do que o site precisa ter. Posso te fazer duas perguntas rápidas para passar o valor certo?', label: 'Interessado' },
    ],
    follow1: 'Oi! Conseguiu ver a minha mensagem sobre um site para a {empresa}?',
    follow2: 'Vou deixar você em paz. Se um dia quiser um site para a {empresa}, é só me chamar aqui.',
  },
  'Vender anúncios': {
    first: 'Olá! Encontrei a {empresa} no Google e {problema}. Trabalho com anúncios para trazer clientes da região. Posso te explicar em 1 minuto?\n\nSe não quiser receber mensagens, responda PARAR.',
    rules: [
      { words: 'sim, pode, quero, explica', reply: 'Legal! Hoje vocês já fazem algum anúncio no Google ou no Instagram?', label: 'Interessado' },
      { words: 'quanto, preço, valor, custa', reply: 'Existe o valor do anúncio, pago direto ao Google ou à Meta, e o meu trabalho. Quanto vocês pensam em investir por mês?', label: 'Negociando' },
    ],
    follow1: 'Oi! Passando para saber se faz sentido conversar sobre trazer mais clientes para a {empresa}.',
    follow2: 'Última mensagem, prometo. Se quiserem falar sobre anúncios, estou por aqui.',
  },
  'Perfil no Google e avaliações': {
    first: 'Olá! Encontrei a {empresa} no Google e {problema}. Ajudo empresas a melhorar o perfil para aparecer mais no mapa. Posso te mostrar o que eu mudaria?\n\nSe não quiser receber mensagens, responda PARAR.',
    rules: [
      { words: 'sim, pode, quero, mostra, manda', reply: 'Beleza! Vou separar os pontos do perfil de vocês e te mando. Quem cuida disso aí?', label: 'Interessado' },
      { words: 'quanto, preço, valor, custa', reply: 'Posso te mostrar primeiro o que precisa ser feito, sem custo, e depois passo o valor. Pode ser?', label: 'Interessado' },
    ],
    follow1: 'Oi! Quer que eu te mostre o que dá para melhorar no perfil da {empresa}?',
    follow2: 'Fico por aqui. Se quiserem aparecer melhor no mapa, é só responder.',
  },
};

const block = (id, x, y, over) => ({ id, x, y, text: '', label: '', answers: [], other: '', silent: null, ...over });

/** The same lists drawn as blocks: answers in the middle column, silence in the right one. */
function toBoard({ rules, follow1, follow2 }) {
  return {
    nodes: [
      block('start', 20, 20, { answers: rules.map((r, i) => ({ words: r.words, next: `r${i}` })), silent: { days: 2, next: 'f1' } }),
      ...rules.map((r, i) => block(`r${i}`, 390, 20 + i * 440, { text: r.reply, label: r.label })),
      block('f1', 390, 900, { text: follow1, silent: { days: 3, next: 'f2' } }),
      block('f2', 760, 900, { text: follow2 }),
    ],
  };
}

export const MODELS = Object.fromEntries(Object.entries(LISTS).map(([name, list]) => [name, { first: list.first, board: toBoard(list) }]));
