# Emissor de NFS-e para MEI

Emite a nota fiscal de serviço do MEI no [Emissor Nacional](https://www.nfse.gov.br/EmissorNacional) a partir de um arquivo `.env`: entra no portal, preenche as telas, confere a revisão, emite e guarda a chave da nota.

Feito em Node.js com Playwright, usando o Chrome ou o Edge que já está no computador.

> **Situação:** os testes rodam contra uma imitação do portal. O preenchimento ainda não foi validado com uma conta real. Comece pelo ambiente de testes oficial (`AMBIENTE=teste`), que não gera nota com valor fiscal.

## O que faz

- Entra com a senha do próprio Emissor Nacional, sem intervenção, ou com a conta gov.br.
- Valida o `.env` antes de abrir o navegador: CPF/CNPJ (inclusive o CNPJ com letras), data, valor e códigos.
- Para se o portal abrir com um CNPJ diferente do seu.
- Só emite se a tela de revisão mostrar o cliente, o valor e o código pedidos.
- Não emite a mesma nota duas vezes por engano, mesmo que a execução anterior tenha caído no meio.
- Salva imagem da revisão e tenta baixar o XML e o PDF.

## Instalação

Precisa do Node.js 22 ou mais novo e do Chrome ou Edge.

```powershell
npm install
Copy-Item .env.example .env
```

Preencha o `.env`. Cada campo está explicado no próprio arquivo.

## Uso

| Comando | O que faz |
| --- | --- |
| `npm run checar` | Confere o `.env` sem abrir o navegador |
| `npm run revisar` | Preenche tudo e para antes de emitir |
| `npm run emitir` | Preenche e emite |

Para atender vários clientes, deixe o acesso no `.env` e os dados de cada nota em outro arquivo:

```powershell
npm run revisar -- --env clientes/exemplo/nota.env
```

As imagens, os arquivos da nota e o registro do que já foi emitido ficam em `notas/`.

## Acesso

| `LOGIN_MODO` | Como funciona |
| --- | --- |
| `senha` | Usa o CNPJ e a senha criados em "Fazer primeiro acesso", no Emissor Nacional. Roda sozinho. |
| `govbr` | Preenche CPF e senha no gov.br. O captcha e o código do celular são resolvidos por você na janela. |

A automação não contorna captcha. A senha fica em texto puro no `.env`, que não vai para o Git; não compartilhe esse arquivo.

## Limites

- Só nota de **serviço**. Venda de produto usa NF-e ou NFC-e, em outro sistema.
- Não cobre cliente no exterior, retenção de ISS, obra, evento nem IBS/CBS.
- O portal pode mudar sem aviso. A versão conferida é a 1.8.0.0, e a automação avisa quando encontra outra.
- O portal pode pedir captcha para baixar o XML e o PDF. Nesse caso, a nota já está emitida e o download é feito pela janela.

## Testes

```powershell
npm test
```

## Estrutura

| Arquivo | Papel |
| --- | --- |
| `src/config.js` | Lê e valida o `.env` |
| `src/portal.js` | Login e telas do Emissor Nacional |
| `src/registro.js` | Evita nota repetida |
| `src/index.js` | Comandos |
| `test/portal-simulado.js` | Imitação do portal usada nos testes |

## Referências

Os nomes dos campos e a ordem de liberação do formulário foram conferidos em projetos públicos, principalmente [nfse-emissor-extension](https://github.com/thgrcarvalho/nfse-emissor-extension) e [Emissor-NFS-e-bot](https://github.com/Sutil/Emissor-NFS-e-bot), ambos MIT.
