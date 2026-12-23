/**
 * Which weaknesses each service actually solves. A problem of the Google profile is not fixed by a site,
 * and offering one for it makes the student look like they did not read their own message.
 */
export const kind = (problem) => (/avalia|^nota |nota baixa|perfil do Google|poucas fotos|sem horário|no Google Maps/i.test(problem) && !/site/i.test(problem) ? 'maps' : 'site');

const SOLVES = {
  // The tags are a service of their own: offering them for someone who did not say so would be making it up.
  sites: (problem, points) => kind(problem) === 'site' && (!/Pixel|Analytics/.test(problem) || points.some((point) => /Pixel/.test(point))),
  gmn: (problem) => kind(problem) === 'maps',
  chatbot: (problem) => /botão de WhatsApp/i.test(problem),
  crm: () => false,
  outro: () => true,
};

export const solves = (service, problem, points = []) => (SOLVES[service] ?? SOLVES.outro)(problem, points);
