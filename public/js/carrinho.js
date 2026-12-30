// Lógica do carrinho ("comanda"), compartilhada entre o cardápio de bebidas/extras
// e o construtor de quentinhas.
// O preço final sempre é conferido de novo no servidor ao fechar o pedido.

const CHAVE_CARRINHO = "quentinhas_carrinho";

function escapeHtml(texto) {
  return String(texto ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatarPreco(valor) {
  return Number(valor || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function gerarChave() {
  return crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random()}`;
}

function lerCarrinho() {
  try {
    const dados = JSON.parse(localStorage.getItem(CHAVE_CARRINHO));
    return Array.isArray(dados) ? dados : [];
  } catch {
    return [];
  }
}

function gravarCarrinho(carrinho) {
  localStorage.setItem(CHAVE_CARRINHO, JSON.stringify(carrinho));
  if (typeof renderizarCarrinho === "function") renderizarCarrinho();
}

function adicionarProdutoAoCarrinho(produtoId) {
  const carrinho = lerCarrinho();
  const existente = carrinho.find((i) => i.tipo === "produto" && i.id === produtoId);
  if (existente) {
    existente.quantidade += 1;
  } else {
    carrinho.push({ tipo: "produto", chave: produtoId, id: produtoId, quantidade: 1 });
  }
  gravarCarrinho(carrinho);
  if (typeof abrirCarrinho === "function") abrirCarrinho();
}

function adicionarMonteAoCarrinho({ tamanhoId, selecoes, nome, precoUnitario }) {
  const carrinho = lerCarrinho();
  carrinho.push({
    tipo: "monte",
    chave: gerarChave(),
    tamanhoId,
    selecoes,
    nome,
    precoUnitario,
    quantidade: 1,
  });
  gravarCarrinho(carrinho);
  if (typeof abrirCarrinho === "function") abrirCarrinho();
}

function alterarQuantidadeCarrinho(chave, delta) {
  let carrinho = lerCarrinho();
  const item = carrinho.find((i) => i.chave === chave);
  if (!item) return;
  item.quantidade += delta;
  if (item.quantidade <= 0) {
    carrinho = carrinho.filter((i) => i.chave !== chave);
  }
  gravarCarrinho(carrinho);
}

// Lista de produtos (bebidas/extras) usada para resolver nome/preço dos itens tipo "produto".
// Compartilha a mesma promessa em andamento para evitar requisições duplicadas na mesma página.
let PRODUTOS_CARRINHO = [];
let produtosCarregados = false;
let promessaProdutos = null;

function limparProdutosIndisponiveisDoCarrinho() {
  if (!produtosCarregados) return;
  const carrinho = lerCarrinho();
  const filtrado = carrinho.filter((item) => {
    if (item.tipo === "monte") return true;
    return PRODUTOS_CARRINHO.some((p) => p.id === item.id);
  });
  if (filtrado.length !== carrinho.length) {
    localStorage.setItem(CHAVE_CARRINHO, JSON.stringify(filtrado));
  }
}

async function carregarProdutosParaCarrinho() {
  if (promessaProdutos) return promessaProdutos;
  promessaProdutos = (async () => {
    try {
      const resp = await fetch("/api/produtos");
      if (!resp.ok) throw new Error();
      PRODUTOS_CARRINHO = await resp.json();
      produtosCarregados = true;
      limparProdutosIndisponiveisDoCarrinho();
    } catch {
      PRODUTOS_CARRINHO = [];
      produtosCarregados = false;
      promessaProdutos = null;
    }
    if (typeof renderizarCarrinho === "function") renderizarCarrinho();
    return PRODUTOS_CARRINHO;
  })();
  return promessaProdutos;
}

function calcularTotalCarrinho() {
  const carrinho = lerCarrinho();
  let total = 0;
  for (const item of carrinho) {
    if (item.tipo === "monte") {
      total += item.precoUnitario * item.quantidade;
    } else {
      const produto = PRODUTOS_CARRINHO.find((p) => p.id === item.id);
      if (produto) total += produto.preco * item.quantidade;
    }
  }
  return total;
}

function renderizarCarrinho() {
  const carrinho = lerCarrinho();
  const listaEl = document.getElementById("lista-itens-carrinho");
  const totalEl = document.getElementById("valor-total");
  const contagemEl = document.getElementById("contagem-carrinho");
  const botaoFinalizarEl = document.getElementById("botao-finalizar");
  if (!listaEl) return;

  const itensVisiveis = carrinho
    .map((item) => {
      if (item.tipo === "monte") {
        return { item, nome: item.nome, precoUnitario: item.precoUnitario };
      }
      const produto = PRODUTOS_CARRINHO.find((p) => p.id === item.id);
      if (!produto) return null;
      return { item, nome: produto.nome, precoUnitario: produto.preco };
    })
    .filter(Boolean);

  const totalItens = itensVisiveis.reduce((s, x) => s + x.item.quantidade, 0);
  if (contagemEl) contagemEl.textContent = totalItens;

  if (itensVisiveis.length === 0) {
    listaEl.innerHTML = `<div class="vazio-carrinho">Sua comanda está vazia.<br>Monte uma quentinha ou escolha uma bebida 🍱</div>`;
    if (totalEl) totalEl.textContent = formatarPreco(0);
    if (botaoFinalizarEl) botaoFinalizarEl.disabled = true;
    return;
  }

  listaEl.innerHTML = itensVisiveis
    .map(({ item, nome, precoUnitario }) => {
      const subtotal = precoUnitario * item.quantidade;
      return `
      <div class="item-carrinho">
        <div>
          <div class="nome-item">${escapeHtml(nome)}</div>
          <div class="controles-qtd">
            <button type="button" data-chave="${escapeHtml(item.chave)}" data-delta="-1" aria-label="Diminuir">−</button>
            <span>${item.quantidade}</span>
            <button type="button" data-chave="${escapeHtml(item.chave)}" data-delta="1" aria-label="Aumentar">+</button>
          </div>
        </div>
        <div class="preco-item">${formatarPreco(subtotal)}</div>
      </div>
    `;
    })
    .join("");

  listaEl.querySelectorAll(".controles-qtd button[data-chave]").forEach((btn) => {
    btn.addEventListener("click", () => {
      alterarQuantidadeCarrinho(btn.dataset.chave, Number(btn.dataset.delta));
    });
  });

  const total = calcularTotalCarrinho();
  if (totalEl) totalEl.textContent = formatarPreco(total);
  if (botaoFinalizarEl) botaoFinalizarEl.disabled = false;
}

function abrirCarrinho() {
  document.getElementById("painel-carrinho")?.classList.add("aberto");
  document.getElementById("fundo-escurecido")?.classList.add("visivel");
}
function fecharCarrinho() {
  document.getElementById("painel-carrinho")?.classList.remove("aberto");
  document.getElementById("fundo-escurecido")?.classList.remove("visivel");
}

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("botao-abrir-carrinho")?.addEventListener("click", abrirCarrinho);
  document.getElementById("botao-fechar-carrinho")?.addEventListener("click", fecharCarrinho);
  document.getElementById("fundo-escurecido")?.addEventListener("click", fecharCarrinho);
  document.getElementById("botao-finalizar")?.addEventListener("click", () => {
    window.location.href = "checkout.html";
  });
  carregarProdutosParaCarrinho();
  renderizarCarrinho();
});
