/** What the student sells: the services to choose from and the questions of each. Used by the page and by the server. */
export const SERVICES = [
  { id: 'sites', name: 'Vender sites', example: 'Ex.: entrego em 7 dias, com o texto pronto.', points: [
    'Entrego sites rápidos de fazer', 'O site abre rápido no celular', 'Botão de WhatsApp em destaque', 'Posiciono o site no Google', 'Textos inclusos', 'Domínio e hospedagem inclusos', 'Faço a manutenção',
    'Instalo o Pixel do Meta e o Google Analytics'] },
  { id: 'gmn', name: 'Google Meu Negócio', example: 'Ex.: cuido do perfil todo mês e mostro o que mudou.', points: [
    'Crio ou reivindico o perfil', 'Organizo fotos, horários e serviços', 'Ajudo a conseguir mais avaliações', 'Respondo as avaliações', 'Publico novidades toda semana', 'Trabalho a posição no Google Maps'] },
  { id: 'chatbot', name: 'Automação de chatbot', example: 'Ex.: o robô fala do jeito da empresa e não parece robô.', points: [
    'Responde na hora, 24 horas', 'Agenda horários sozinho', 'Tira as dúvidas mais comuns', 'Passa para uma pessoa quando precisa', 'Funciona no WhatsApp', 'Filtra o cliente antes de chegar na equipe'] },
  { id: 'crm', name: 'CRM', example: 'Ex.: configuro, treino a equipe e acompanho no primeiro mês.', points: [
    'Mostra quem ainda não foi respondido', 'Lembra de retornar o contato', 'Funil de vendas visual', 'Guarda o histórico de cada cliente', 'Ligado ao WhatsApp', 'Treino a equipe'] },
  { id: 'outro', name: 'Outro', example: 'Ex.: o que você faz melhor que os outros.', points: [] },
];

const serviceOf = (id) => SERVICES.find((s) => s.id === id);
const line = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** The answers as they may be kept, or null when there is not enough to write with. */
export function cleanOffer(raw) {
  const service = serviceOf(raw?.service);
  if (!service) return null;
  const offer = {
    service: service.id,
    other: service.id === 'outro' ? line(raw.other, 80) : '',
    points: service.points.filter((point) => Array.isArray(raw.points) && raw.points.includes(point)),
    difference: line(raw.difference, 500),
    proof: line(raw.proof, 300),
    next: line(raw.next, 200),
  };
  if (service.id === 'outro' && !offer.other) return null;
  return offer.points.length || offer.difference ? offer : null;
}

export function describeOffer(offer) {
  return [
    `Serviço: ${offer.other || serviceOf(offer.service).name}`,
    offer.points.length ? `O que faz: ${offer.points.join('; ')}` : '',
    offer.difference ? `Diferencial: ${offer.difference}` : '',
    offer.proof ? `Resultado que pode citar: ${offer.proof}` : '',
    offer.next ? `Oferta para começar: ${offer.next}` : '',
  ].filter(Boolean).join('\n');
}

/** What is in the database: the answers, or the free text of before the questions existed. */
export function readOffer(stored) {
  if (!stored) return null;
  try {
    const offer = cleanOffer(JSON.parse(stored));
    if (offer) return offer;
  } catch { /* plain text */ }
  return { service: 'outro', other: 'Meu serviço', points: [], difference: stored.slice(0, 500), proof: '', next: '' };
}
