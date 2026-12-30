// Valida uma quentinha montada pelo cliente contra a configuração atual
// (server/data/opcoes-quentinha.json) e calcula o preço correto.
// Nunca confie em preços vindos do front-end: este módulo é a única fonte da verdade.

const MAX_ITENS_POR_GRUPO = 30;

function validarECalcularMonte(escolha, config, disponibilidadeHoje) {
  if (!escolha || typeof escolha !== "object") {
    throw new Erro("Configuração de quentinha inválida.");
  }

  const { tamanhoId, selecoes } = escolha;
  if (selecoes !== undefined && (typeof selecoes !== "object" || selecoes === null || Array.isArray(selecoes))) {
    throw new Erro("Seleções de ingredientes inválidas.");
  }

  const tamanho = (config.tamanhos || []).find((t) => t.id === tamanhoId && t.ativo !== false);
  if (!tamanho) {
    throw new Erro("Tamanho de quentinha inválido ou indisponível.");
  }

  let total = Math.max(0, Number(tamanho.preco) || 0);
  const resumoPartes = [];
  const ingredientes = [];

  for (const grupo of config.grupos || []) {
    if (grupo.ativo === false) continue;

    const brutoSelecionado = selecoes ? selecoes[grupo.id] : undefined;
    if (brutoSelecionado !== undefined && !Array.isArray(brutoSelecionado)) {
      throw new Erro(`Seleção inválida em "${grupo.nome}".`);
    }
    const idsSelecionados = brutoSelecionado || [];
    if (idsSelecionados.length > MAX_ITENS_POR_GRUPO) {
      throw new Erro(`Quantidade excessiva de itens em "${grupo.nome}".`);
    }

    const itensValidos = (grupo.itens || []).filter((i) => i.ativo !== false);
    const idsPermitidosHoje = disponibilidadeHoje?.[grupo.id];

    const itensEscolhidos = idsSelecionados.map((id) => {
      const item = itensValidos.find((i) => i.id === id);
      if (!item) throw new Erro(`Item inválido em "${grupo.nome}".`);
      if (idsPermitidosHoje && !idsPermitidosHoje.includes(id)) {
        throw new Erro(`"${item.nome}" não está disponível no cardápio de hoje.`);
      }
      return item;
    });

    if (grupo.modoSelecao === "unica") {
      if (itensEscolhidos.length > 1) {
        throw new Erro(`Escolha só um item em "${grupo.nome}".`);
      }
    } else if (!grupo.contavel) {
      // Grupos não contáveis não permitem repetir o mesmo item.
      const unicos = new Set(idsSelecionados);
      if (unicos.size !== idsSelecionados.length) {
        throw new Erro(`Não é possível repetir itens em "${grupo.nome}".`);
      }
    }

    if (grupo.obrigatorio && itensEscolhidos.length === 0) {
      const temOpcoesDisponiveis = itensValidos.some((i) => !idsPermitidosHoje || idsPermitidosHoje.includes(i.id));
      if (temOpcoesDisponiveis) {
        throw new Erro(`Escolha uma opção em "${grupo.nome}".`);
      }
    }

    if (itensEscolhidos.length === 0) continue;

    if (grupo.tipo === "inclusa") {
      const limite = grupo.limites?.[tamanhoId] ?? 0;
      const nomes = [];

      itensEscolhidos.forEach((item, idx) => {
        if (idx < limite) {
          nomes.push(item.nome);
          ingredientes.push(item.nome);
        } else {
          total += Math.max(0, Number(item.precoExtra) || 0);
          nomes.push(`${item.nome} (extra)`);
          ingredientes.push(`${item.nome} (extra)`);
        }
      });

      resumoPartes.push(nomes.join(", "));
    } else if (grupo.tipo === "adicional") {
      for (const item of itensEscolhidos) {
        total += Math.max(0, Number(item.precoExtra) || 0);
        ingredientes.push(`${item.nome} (adicional)`);
      }
      resumoPartes.push(`+ ${itensEscolhidos.map((i) => i.nome).join(", ")}`);
    }
  }

  const nomeBase = `Quentinha ${tamanho.nome}`;
  const nome = `${nomeBase}${resumoPartes.length ? " — " + resumoPartes.join("; ") : ""}`;

  return {
    nome,
    nomeBase,
    preco: Number(total.toFixed(2)),
    ingredientes,
  };
}

class Erro extends Error {}

module.exports = { validarECalcularMonte, ErroValidacaoMonte: Erro };
