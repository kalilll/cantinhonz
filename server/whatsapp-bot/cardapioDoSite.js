// Lê o cardápio que o dono marca no painel do site (aba "Cardápio da Semana":
// padrão por dia + substituição por data) e traduz pras seções da imagem do
// WhatsApp. Assim os pratos são marcados uma vez só e valem pro site e pra imagem.
const db = require('../db');
const { calcularDisponibilidadeEm } = require('../disponibilidadeHoje');

const ehArroz = (nome) => /arroz|baião|baiao/i.test(nome);
// Itens da salada se chamam só "Crua"/"Cozida" no cadastro; na imagem fica "Salada Cozida".
const nomeDaSalada = (nome) => (/salada/i.test(nome) ? nome : `Salada ${nome}`);

// Retorna só as seções que o painel define pra essa data (chaves ausentes =
// "sem configuração", e quem chama usa o cardápio padrão da imagem no lugar).
function itensDoSitePara(data) {
  const disp = calcularDisponibilidadeEm(data, db.getDisponibilidadeSemanal(), db.getSubstituicoes());
  if (!disp) return {};

  const { grupos = [] } = db.getOpcoesQuentinha();
  const itensDoGrupo = (grupoId) => {
    const ids = disp[grupoId];
    if (!Array.isArray(ids)) return null;
    const grupo = grupos.find((g) => g.id === grupoId && g.ativo !== false);
    if (!grupo) return null;
    // ordem do cadastro, só itens ativos e marcados pra esse dia
    return grupo.itens.filter((i) => i.ativo !== false && ids.includes(i.id)).map((i) => i.nome);
  };

  const resultado = {};
  const proteinas = itensDoGrupo('proteinas');
  if (proteinas) resultado.proteinas = proteinas;

  const acomp = itensDoGrupo('acompanhamentos');
  if (acomp) {
    resultado.arroz = acomp.filter(ehArroz);
    resultado.acompanhamentos = acomp.filter((n) => !ehArroz(n));
  }

  const saladas = itensDoGrupo('salada');
  if (saladas) resultado.saladas = saladas.map(nomeDaSalada);

  return resultado;
}

module.exports = { itensDoSitePara };
