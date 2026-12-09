import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const URLS = {
  teste: 'https://www.producaorestrita.nfse.gov.br/EmissorNacional',
  producao: 'https://www.nfse.gov.br/EmissorNacional',
};

export class ErroConfig extends Error {}

// Desde 2026 o CNPJ pode ter letras, então só a pontuação é removida.
export const limparDocumento = (v) => String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

function digito(base, pesos) {
  const soma = pesos.reduce((s, p, i) => s + (base.charCodeAt(i) - 48) * p, 0);
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

export function documentoValido(valor) {
  const doc = limparDocumento(valor);
  if (/^(.)\1+$/.test(doc)) return false;
  if (/^\d{11}$/.test(doc)) {
    const d1 = digito(doc, [10, 9, 8, 7, 6, 5, 4, 3, 2]);
    const d2 = digito(doc, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
    return doc.endsWith(`${d1}${d2}`);
  }
  if (/^[0-9A-Z]{12}\d{2}$/.test(doc)) {
    const pesos = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    return doc.endsWith(`${digito(doc, pesos)}${digito(doc, [6, ...pesos])}`);
  }
  return false;
}

// Trabalha em centavos inteiros. "1.500" é mil e quinhentos, nunca 1,50.
export function paraCentavos(texto) {
  const v = String(texto ?? '').replace(/R\$|\s/g, '');
  let m = v.match(/^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/);
  if (!m) m = v.match(/^(\d+)\.(\d{1,2})$/);
  if (!m) return null;
  return Number(m[1].replace(/\./g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

export function formatarCentavos(centavos) {
  const inteiro = String(Math.trunc(centavos / 100)).replace(/\B(?=(\d{3})+$)/g, '.');
  return `${inteiro},${String(centavos % 100).padStart(2, '0')}`;
}

const formatarData = (d) =>
  [d.getDate(), d.getMonth() + 1].map((n) => String(n).padStart(2, '0')).join('/') + `/${d.getFullYear()}`;

function lerData(texto) {
  const m = texto.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return formatarData(d) === texto ? d : null;
}

export function lerArquivoEnv(caminho) {
  if (!existsSync(caminho)) throw new ErroConfig(`Não achei o arquivo ${caminho}. Copie .env.example para .env e preencha.`);
  const texto = readFileSync(caminho, 'utf8').replace(/^﻿/, '');
  // Sem aspas, tudo depois do # vira comentário e a senha chega cortada no portal.
  if (/^\s*LOGIN_SENHA\s*=\s*[^'"`\s#][^\r\n]*#/m.test(texto) || /^\s*LOGIN_SENHA\s*=\s*#\S/m.test(texto)) {
    throw new ErroConfig("A LOGIN_SENHA tem # sem aspas. Escreva entre aspas simples: LOGIN_SENHA='...'");
  }
  return parseEnv(texto);
}

export function montarConfig(env, hoje = new Date()) {
  const erros = [];
  const v = (nome) => String(env[nome] ?? '').trim();
  const obrigatorio = (nome) => {
    if (!v(nome)) erros.push(`${nome} está vazio`);
    return v(nome);
  };
  const opcao = (nome, padrao, opcoes) => {
    const valor = (v(nome) || padrao).toLowerCase();
    if (!opcoes.includes(valor)) erros.push(`${nome} deve ser ${opcoes.join(' ou ')}`);
    return valor;
  };
  const documento = (nome) => {
    const valor = obrigatorio(nome);
    if (valor && !documentoValido(valor)) erros.push(`${nome} não é um CPF/CNPJ válido`);
    return limparDocumento(valor);
  };

  const ambiente = opcao('AMBIENTE', 'teste', Object.keys(URLS));
  const modo = opcao('LOGIN_MODO', 'senha', ['senha', 'govbr']);
  const semJanela = opcao('SEM_JANELA', 'false', ['true', 'false']) === 'true';
  if (modo === 'govbr' && semJanela) erros.push('SEM_JANELA=true não funciona com LOGIN_MODO=govbr: o captcha precisa da janela');

  const usuario = documento('LOGIN_USUARIO');
  if (modo === 'govbr' && usuario && usuario.length !== 11) erros.push('LOGIN_USUARIO deve ser o seu CPF no modo govbr');
  const senha = String(env.LOGIN_SENHA ?? '');
  if (!senha) erros.push('LOGIN_SENHA está vazio');

  const prestadorCnpj = documento('PRESTADOR_CNPJ');
  if (prestadorCnpj && prestadorCnpj.length !== 14) erros.push('PRESTADOR_CNPJ deve ser um CNPJ');
  const tomadorDocumento = documento('TOMADOR_DOCUMENTO');
  if (tomadorDocumento && tomadorDocumento === prestadorCnpj) erros.push('TOMADOR_DOCUMENTO é igual ao PRESTADOR_CNPJ');

  const competencia = v('COMPETENCIA') || formatarData(hoje);
  const data = lerData(competencia);
  if (!data) erros.push('COMPETENCIA deve ser uma data dd/mm/aaaa');
  else if (data > hoje) erros.push('COMPETENCIA não pode ser no futuro');

  const municipio = obrigatorio('SERVICO_MUNICIPIO').replace(/\s*\/\s*/, '/');
  if (municipio && !/^[^/]+\/[A-Za-z]{2}$/.test(municipio)) erros.push('SERVICO_MUNICIPIO deve ser Cidade/UF');
  const codigo = obrigatorio('SERVICO_CODIGO');
  if (codigo && !/^\d{2}\.\d{2}\.\d{2}$/.test(codigo)) erros.push('SERVICO_CODIGO deve ser 00.00.00');
  const descricao = obrigatorio('SERVICO_DESCRICAO');

  const centavos = paraCentavos(obrigatorio('SERVICO_VALOR'));
  if (v('SERVICO_VALOR') && !centavos) erros.push('SERVICO_VALOR deve ser maior que zero, ex.: 1500,00');
  if (v('SIMPLES_REGIME') && !/^[123]$/.test(v('SIMPLES_REGIME'))) erros.push('SIMPLES_REGIME deve ser 1, 2 ou 3');

  if (erros.length) throw new ErroConfig(`Corrija o .env:\n- ${erros.join('\n- ')}`);

  return {
    ambiente,
    url: URLS[ambiente],
    semJanela,
    login: { modo, usuario, senha },
    prestadorCnpj,
    tomador: {
      documento: tomadorDocumento,
      nome: v('TOMADOR_NOME'),
      email: v('TOMADOR_EMAIL'),
      telefone: v('TOMADOR_TELEFONE').replace(/\D/g, ''),
    },
    nota: {
      competencia,
      municipio,
      codigo,
      descricao,
      centavos,
      nbs: v('SERVICO_NBS'),
      codigoMunicipal: v('SERVICO_CODIGO_MUNICIPAL'),
      regime: v('SIMPLES_REGIME'),
    },
  };
}
