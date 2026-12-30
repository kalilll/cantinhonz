// Calcula quais itens de cada grupo estão disponíveis numa determinada data,
// combinando o padrão da semana com uma eventual substituição pontual.
// Usa explicitamente o fuso configurado (TIMEZONE / TZ, padrão America/Fortaleza)
// para evitar virar o cardápio às 21h em servidores rodando em UTC.

const DIAS_SEMANA = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];
const FUSO_PADRAO = process.env.TIMEZONE || process.env.TZ || "America/Fortaleza";

function partesDataNoFuso(data, fuso = FUSO_PADRAO) {
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: fuso,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
    });
    const partes = Object.fromEntries(fmt.formatToParts(data).map((p) => [p.type, p.value]));
    const mapaDia = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return {
      ano: partes.year,
      mes: partes.month,
      dia: partes.day,
      diaSemanaIdx: mapaDia[partes.weekday] ?? data.getDay(),
    };
  } catch {
    return {
      ano: String(data.getFullYear()),
      mes: String(data.getMonth() + 1).padStart(2, "0"),
      dia: String(data.getDate()).padStart(2, "0"),
      diaSemanaIdx: data.getDay(),
    };
  }
}

function formatarDataLocal(data) {
  const { ano, mes, dia } = partesDataNoFuso(data);
  return `${ano}-${mes}-${dia}`;
}

function nomeDiaSemana(data) {
  const { diaSemanaIdx } = partesDataNoFuso(data);
  return DIAS_SEMANA[diaSemanaIdx];
}

function calcularDisponibilidadeEm(data, disponibilidadeSemanal, substituicoes) {
  const chaveData = formatarDataLocal(data);
  const dia = nomeDiaSemana(data);

  const substituicaoDoDia = substituicoes[chaveData];
  const padraoDoDia = disponibilidadeSemanal[dia];

  if (substituicaoDoDia) {
    return { ...(padraoDoDia || {}), ...substituicaoDoDia };
  }

  return padraoDoDia;
}

module.exports = { DIAS_SEMANA, formatarDataLocal, nomeDiaSemana, calcularDisponibilidadeEm };
