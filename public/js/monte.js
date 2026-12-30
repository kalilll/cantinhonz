// Construtor de quentinha: cliente escolhe tamanho + itens de cada grupo,
// respeitando os limites de cada grupo (que variam por tamanho) e vendo o
// preço atualizar em tempo real. O preço final é sempre recalculado no
// servidor ao fechar o pedido (ver server/monteQuentinha.js).

let config = { tamanhos: [], grupos: [] };
let tamanhoSelecionado = null;
let selecoes = {}; // { grupoId: [itemId, itemId, ...] }

const elSelecaoTamanho = document.getElementById("selecao-tamanho");
const elGrupos = document.getElementById("grupos-montagem");
const elTotal = document.getElementById("total-monte");
const elBotaoAdicionar = document.getElementById("botao-adicionar-monte");
const elErro = document.getElementById("area-erro");

function limiteDoGrupo(grupo) {
  if (!tamanhoSelecionado) return 0;
  return grupo.limites?.[tamanhoSelecionado] ?? 0;
}

function contarOcorrencias(lista, itemId) {
  return lista.filter((id) => id === itemId).length;
}

function temCardapioHoje() {
  const gruposInclusos = (config.grupos || []).filter((g) => g.tipo === "inclusa");
  if (gruposInclusos.length === 0) return (config.grupos || []).some((g) => (g.itens || []).length > 0);
  return gruposInclusos.some((g) => (g.itens || []).length > 0);
}

function calcularTotal() {
  const tamanho = config.tamanhos.find((t) => t.id === tamanhoSelecionado);
  if (!tamanho) return 0;
  let total = tamanho.preco;

  for (const grupo of config.grupos) {
    const escolhidos = selecoes[grupo.id] || [];
    if (escolhidos.length === 0) continue;

    if (grupo.tipo === "adicional") {
      for (const itemId of escolhidos) {
        const item = grupo.itens.find((i) => i.id === itemId);
        if (item) total += item.precoExtra || 0;
      }
    } else if (grupo.tipo === "inclusa") {
      const limite = limiteDoGrupo(grupo);
      escolhidos.forEach((itemId, idx) => {
        if (idx < limite) return;
        const item = grupo.itens.find((i) => i.id === itemId);
        if (item) total += item.precoExtra || 0;
      });
    }
  }
  return total;
}

function montarNomeResumo() {
  const tamanho = config.tamanhos.find((t) => t.id === tamanhoSelecionado);
  const partes = [];
  for (const grupo of config.grupos) {
    const escolhidos = selecoes[grupo.id] || [];
    if (escolhidos.length === 0) continue;
    const limite = grupo.tipo === "inclusa" ? limiteDoGrupo(grupo) : null;

    const contagem = new Map();
    escolhidos.forEach((id, idx) => {
      const item = grupo.itens.find((i) => i.id === id);
      if (!item) return;
      const extra = limite !== null && idx >= limite;
      const chave = `${item.nome}${extra ? " (extra)" : ""}`;
      contagem.set(chave, (contagem.get(chave) || 0) + 1);
    });
    const nomes = [...contagem.entries()].map(([nome, qtd]) => (qtd > 1 ? `${qtd}× ${nome}` : nome));

    partes.push(grupo.tipo === "adicional" ? `+ ${nomes.join(", ")}` : nomes.join(", "));
  }
  return `Quentinha ${tamanho?.nome || ""}${partes.length ? " — " + partes.join("; ") : ""}`;
}

function selecionarTamanho(id) {
  tamanhoSelecionado = id;
  renderizarTudo();
}

function alternarItem(grupo, itemId) {
  const escolhidos = selecoes[grupo.id] || [];
  const jaEscolhido = escolhidos.includes(itemId);

  if (jaEscolhido) {
    selecoes[grupo.id] = escolhidos.filter((id) => id !== itemId);
  } else {
    selecoes[grupo.id] = [...escolhidos, itemId];
  }
  renderizarTudo();
}

function alterarContador(grupo, itemId, delta) {
  const escolhidos = selecoes[grupo.id] || [];
  if (delta > 0) {
    selecoes[grupo.id] = [...escolhidos, itemId];
  } else {
    const posicao = escolhidos.lastIndexOf(itemId);
    if (posicao !== -1) {
      selecoes[grupo.id] = escolhidos.slice(0, posicao).concat(escolhidos.slice(posicao + 1));
    }
  }
  renderizarTudo();
}

function selecionarUnico(grupo, itemId) {
  selecoes[grupo.id] = itemId ? [itemId] : [];
  renderizarTudo();
}

function renderizarSelecaoTamanho() {
  elSelecaoTamanho.innerHTML = config.tamanhos
    .map(
      (t) => `
    <div class="cartao-tamanho ${t.id === tamanhoSelecionado ? "selecionado" : ""}" data-tamanho="${escapeHtml(t.id)}">
      <div class="nome-tamanho">${escapeHtml(t.nome)}</div>
      <div class="preco-tamanho">${formatarPreco(t.preco)}</div>
    </div>
  `
    )
    .join("");

  elSelecaoTamanho.querySelectorAll(".cartao-tamanho").forEach((el) => {
    el.addEventListener("click", () => selecionarTamanho(el.dataset.tamanho));
  });
}

function renderizarGrupoMultipla(grupo, escolhidos, limite) {
  const dentroDoLimite = limite === null || escolhidos.length <= limite;

  const contador = `
    <span class="contador-grupo ${!dentroDoLimite ? "completo" : ""}">
      ${limite !== null ? `${Math.min(escolhidos.length, limite)}/${limite} incluídos${escolhidos.length > limite ? ` + ${escolhidos.length - limite} extra` : ""}` : `${escolhidos.length} escolhido(s)`}
    </span>
  `;

  const itensHtml = grupo.itens
    .map((item) => {
      if (grupo.contavel) {
        const qtd = contarOcorrencias(escolhidos, item.id);
        const ultimaPosicao = escolhidos.lastIndexOf(item.id);
        const algumaUnidadeExtra = qtd > 0 && limite !== null && ultimaPosicao >= limite;
        return `
        <div class="opcao-item ${qtd > 0 ? "marcado" : ""}">
          <span>${escapeHtml(item.nome)}
            ${algumaUnidadeExtra ? `<span class="preco-extra-item">+ ${formatarPreco(item.precoExtra || 0)} cada extra</span>` : grupo.tipo === "inclusa" && qtd > 0 ? `<span class="preco-extra-item incluso">incluso</span>` : grupo.tipo === "adicional" ? `<span class="preco-extra-item">+ ${formatarPreco(item.precoExtra || 0)}</span>` : ""}
          </span>
          <span class="contador-stepper" data-grupo="${escapeHtml(grupo.id)}" data-item="${escapeHtml(item.id)}">
            <button type="button" class="botao-stepper" data-delta="-1" ${qtd === 0 ? "disabled" : ""}>−</button>
            <span class="valor-stepper">${qtd}</span>
            <button type="button" class="botao-stepper" data-delta="1">+</button>
          </span>
        </div>
      `;
      }

      const posicao = escolhidos.indexOf(item.id);
      const marcado = posicao !== -1;
      const ehExtra = grupo.tipo === "adicional" || (marcado && limite !== null && posicao >= limite);
      return `
      <div class="opcao-item ${marcado ? "marcado" : ""}" data-grupo="${escapeHtml(grupo.id)}" data-item="${escapeHtml(item.id)}">
        <span><span class="marca-check">${marcado ? "✓" : ""}</span> ${escapeHtml(item.nome)}</span>
        ${ehExtra ? `<span class="preco-extra-item">+ ${formatarPreco(item.precoExtra || 0)}</span>` : grupo.tipo === "inclusa" && marcado ? `<span class="preco-extra-item incluso">incluso</span>` : ""}
      </div>
    `;
    })
    .join("");

  return `
    <div class="grupo-montagem">
      <div class="cabecalho-grupo">
        <h3>${escapeHtml(grupo.nome)}</h3>
        ${contador}
      </div>
      <div class="grade-itens-grupo">${itensHtml}</div>
    </div>
  `;
}

function renderizarGrupoUnica(grupo, escolhidos, limite) {
  const idEscolhido = escolhidos[0] || null;
  const sempreGratis = grupo.tipo === "inclusa" && limite >= 1;

  const opcoes = [];
  if (!grupo.obrigatorio) {
    opcoes.push(`
      <label class="opcao-radio ${!idEscolhido ? "marcado" : ""}">
        <input type="radio" name="radio-${escapeHtml(grupo.id)}" ${!idEscolhido ? "checked" : ""} data-grupo="${escapeHtml(grupo.id)}" data-item="">
        <span>Nenhum</span>
      </label>
    `);
  }
  for (const item of grupo.itens) {
    const marcado = idEscolhido === item.id;
    const mostrarPreco = grupo.tipo === "adicional" || !sempreGratis;
    opcoes.push(`
      <label class="opcao-radio ${marcado ? "marcado" : ""}">
        <input type="radio" name="radio-${escapeHtml(grupo.id)}" ${marcado ? "checked" : ""} data-grupo="${escapeHtml(grupo.id)}" data-item="${escapeHtml(item.id)}">
        <span>${escapeHtml(item.nome)}</span>
        ${mostrarPreco ? `<span class="preco-extra-item">+ ${formatarPreco(item.precoExtra || 0)}</span>` : `<span class="preco-extra-item incluso">incluso</span>`}
      </label>
    `);
  }

  return `
    <div class="grupo-montagem">
      <div class="cabecalho-grupo">
        <h3>${escapeHtml(grupo.nome)}</h3>
        <span class="contador-grupo">${grupo.obrigatorio ? "obrigatório" : "opcional"}</span>
      </div>
      <div class="grade-radios-grupo">${opcoes.join("")}</div>
    </div>
  `;
}

function renderizarGrupos() {
  if (!temCardapioHoje()) {
    elGrupos.innerHTML = `<div class="aviso-erro">Hoje não estamos atendendo pedidos de quentinha (sem cardápio disponível para hoje).</div>`;
    return;
  }

  if (!tamanhoSelecionado) {
    elGrupos.innerHTML = `<p style="color:#8c8672">Escolha um tamanho para começar a montar sua quentinha.</p>`;
    return;
  }

  const gruposComItens = config.grupos.filter((g) => Array.isArray(g.itens) && g.itens.length > 0);
  elGrupos.innerHTML = gruposComItens
    .map((grupo) => {
      const escolhidos = selecoes[grupo.id] || [];
      const limite = grupo.tipo === "inclusa" ? limiteDoGrupo(grupo) : null;

      return grupo.modoSelecao === "unica"
        ? renderizarGrupoUnica(grupo, escolhidos, limite)
        : renderizarGrupoMultipla(grupo, escolhidos, limite);
    })
    .join("");

  elGrupos.querySelectorAll(".opcao-item[data-grupo]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest(".contador-stepper")) return;
      const grupo = config.grupos.find((g) => g.id === el.dataset.grupo);
      if (grupo) alternarItem(grupo, el.dataset.item);
    });
  });

  elGrupos.querySelectorAll(".contador-stepper").forEach((el) => {
    el.querySelectorAll(".botao-stepper").forEach((btn) => {
      btn.addEventListener("click", () => {
        const grupo = config.grupos.find((g) => g.id === el.dataset.grupo);
        if (grupo) alterarContador(grupo, el.dataset.item, Number(btn.dataset.delta));
      });
    });
  });

  elGrupos.querySelectorAll('input[type="radio"][data-grupo]').forEach((el) => {
    el.addEventListener("change", () => {
      const grupo = config.grupos.find((g) => g.id === el.dataset.grupo);
      if (grupo) selecionarUnico(grupo, el.dataset.item || null);
    });
  });
}

function renderizarTotal() {
  elTotal.textContent = formatarPreco(calcularTotal());
  elBotaoAdicionar.disabled = !tamanhoSelecionado || !temCardapioHoje();
}

function renderizarTudo() {
  renderizarSelecaoTamanho();
  renderizarGrupos();
  renderizarTotal();
}

elBotaoAdicionar.addEventListener("click", () => {
  if (!tamanhoSelecionado || !temCardapioHoje()) return;

  // Confere todos os grupos obrigatórios que possuem opções disponíveis hoje
  for (const grupo of config.grupos) {
    if (grupo.obrigatorio && grupo.itens.length > 0 && (selecoes[grupo.id] || []).length === 0) {
      elErro.innerHTML = `<div class="aviso-erro">Escolha uma opção em "${escapeHtml(grupo.nome)}" antes de adicionar.</div>`;
      setTimeout(() => {
        elErro.innerHTML = "";
      }, 3500);
      return;
    }
  }

  adicionarMonteAoCarrinho({
    tamanhoId: tamanhoSelecionado,
    selecoes: JSON.parse(JSON.stringify(selecoes)),
    nome: montarNomeResumo(),
    precoUnitario: calcularTotal(),
  });

  selecoes = {};
  renderizarTudo();

  elErro.innerHTML = `<div class="aviso-sucesso">Quentinha adicionada à comanda! Pode montar outra ou fechar o pedido.</div>`;
  setTimeout(() => {
    elErro.innerHTML = "";
  }, 3500);
});

async function carregarOpcoes() {
  try {
    const resp = await fetch("/api/opcoes-quentinha");
    if (!resp.ok) throw new Error();
    config = await resp.json();
    if (config.tamanhos.length > 0) {
      tamanhoSelecionado = config.tamanhos[0].id;
    }
    renderizarTudo();
  } catch {
    elGrupos.innerHTML = `<p class="aviso-erro">Não foi possível carregar as opções agora. Atualize a página em instantes.</p>`;
  }
}

carregarOpcoes();
