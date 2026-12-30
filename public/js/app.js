// Cardápio de bebidas e extras avulsos (a quentinha em si é montada em monte.html).
// A lógica do carrinho ("comanda") e escapeHtml vivem em carrinho.js.

let produtosCardapio = [];
let categoriaAtiva = "Todas";

const grade = document.getElementById("grade-cardapio");
const abas = document.getElementById("abas-categorias");

function renderizarAbas() {
  const categorias = ["Todas", ...new Set(produtosCardapio.map((p) => p.categoria))];
  abas.innerHTML = categorias
    .map(
      (c) => `
    <button type="button" class="aba ${c === categoriaAtiva ? "ativa" : ""}" data-categoria="${escapeHtml(c)}">${escapeHtml(c)}</button>
  `
    )
    .join("");

  abas.querySelectorAll(".aba").forEach((btn) => {
    btn.addEventListener("click", () => {
      categoriaAtiva = btn.dataset.categoria;
      renderizarAbas();
      renderizarGrade();
    });
  });
}

function renderizarGrade() {
  const lista =
    categoriaAtiva === "Todas"
      ? produtosCardapio
      : produtosCardapio.filter((p) => p.categoria === categoriaAtiva);

  if (lista.length === 0) {
    grade.innerHTML = `<p style="color:#8c8672">Nenhum item nessa categoria no momento.</p>`;
    return;
  }

  grade.innerHTML = lista
    .map(
      (p) => `
    <article class="prato">
      <span class="categoria-tag">${escapeHtml(p.categoria)}</span>
      <h3>${escapeHtml(p.nome)}</h3>
      <p class="descricao">${escapeHtml(p.descricao || "")}</p>
      <div class="rodape-prato">
        <span class="preco">${formatarPreco(p.preco)}</span>
        <button type="button" class="botao-adicionar" data-produto-id="${escapeHtml(p.id)}">Adicionar</button>
      </div>
    </article>
  `
    )
    .join("");

  grade.querySelectorAll(".botao-adicionar[data-produto-id]").forEach((btn) => {
    btn.addEventListener("click", () => adicionarProdutoAoCarrinho(btn.dataset.produtoId));
  });
}

async function carregarCardapio() {
  try {
    produtosCardapio = await carregarProdutosParaCarrinho();
    if (!produtosCarregados) {
      throw new Error();
    }
    renderizarAbas();
    renderizarGrade();
  } catch {
    grade.innerHTML = `<p class="aviso-erro">Não foi possível carregar o cardápio agora. Atualize a página em instantes.</p>`;
  }
}

carregarCardapio();

// Mostra o link "Meu pedido" se o cliente já tiver feito um pedido neste
// navegador, pra ele conseguir voltar e acompanhar o status quando quiser.
(function exibirLinkMeuPedido() {
  const ultimoPedidoId = localStorage.getItem("quentinhas_ultimo_pedido");
  const link = document.getElementById("link-meu-pedido");
  if (ultimoPedidoId && link) {
    link.href = `pedido-confirmado.html?id=${encodeURIComponent(ultimoPedidoId)}`;
    link.style.display = "inline-flex";
  }
})();
