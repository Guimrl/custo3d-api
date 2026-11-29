# Custo 3D API

API da calculadora de custo de impressão 3D: carretéis de filamento, outros materiais (argolas, ímãs, embalagens…), equipamentos, impressões/orçamentos e precificação.

### Pré-requisitos

- Node.js 20 ou mais recente.
- MongoDB (Atlas gratuito serve).
- Postman ou Insomnia (opcional, para testar as rotas).

## Rodar localmente

1. `npm install`
2. Crie o `.env` a partir do `.env.example` (`DB_CONNECTION`, `JWT_SECRET`, `PORT`).
3. `npm run dev`. A API sobe em http://localhost:3333.

## Scripts

| Comando             | O que faz                                                         |
| ------------------- | ----------------------------------------------------------------- |
| `npm run dev`       | Sobe a API com recarregamento automático (tsx watch)              |
| `npm run build`     | Verifica tipos e empacota `src/server.ts` em `dist/server.js`     |
| `npm start`         | Roda a versão empacotada (`dist/server.js`)                       |
| `npm test`          | Testes do motor de cálculo (`test/*.test.ts`)                     |
| `npm run typecheck` | Verifica os tipos                                                 |
| `npm run lint`      | ESLint com correção automática                                    |
| `npm run db:check`  | Testa a conexão com o MongoDB e conta os registros de cada coleção |

## Rotas

Exceto `/` e `/auth/login`, todas exigem `Authorization: Bearer <token>`.
Erros sempre vêm como `{ "message": "..." }`: 400 dados inválidos, 401 sem login, 404 não encontrado, 502 falha no ImgBB, 503 upload desativado.

| Método | Rota                    | Descrição                                                                     |
| ------ | ----------------------- | ----------------------------------------------------------------------------- |
| GET    | `/`                     | `{ "title": "Custo 3D API" }`, para ver se a API está no ar                   |
| POST   | `/auth/login`           | `{ "username", "password" }` → `{ "token", "user" }`                          |
| GET    | `/auth/me`              | Usuário dono do token                                                         |
| GET    | `/settings`             | Configurações gerais (cria com os padrões na primeira vez)                    |
| PUT    | `/settings`             | Salva só os campos enviados (ex.: `{ "kwhPrice": 1.02 }`)                     |
| GET    | `/equipment`            | Lista impressoras e secadoras                                                 |
| GET    | `/equipment/:id`        | Busca um equipamento                                                          |
| POST   | `/equipment`            | Cadastra                                                                      |
| PUT    | `/equipment/:id`        | Atualiza                                                                      |
| DELETE | `/equipment/:id`        | Remove                                                                        |
| GET    | `/spools`               | Lista carretéis (sem arquivados; `?all=true` traz todos)                      |
| GET    | `/spools/search?q=`     | Busca por material, cor ou marca                                              |
| GET    | `/spools/:id`           | Busca um carretel                                                             |
| POST   | `/spools`               | Cadastra                                                                      |
| PUT    | `/spools/:id`           | Atualiza (também usado para pesar e arquivar)                                 |
| DELETE | `/spools/:id`           | Remove                                                                        |
| GET    | `/supplies`             | Lista outros materiais (sem arquivados; `?all=true` traz todos)               |
| GET    | `/supplies/:id`         | Busca um material                                                             |
| POST   | `/supplies`             | Cadastra (sem `quantityRemaining`, assume tudo que foi comprado)              |
| POST   | `/supplies/:id/restock` | Repõe estoque: `{ "quantity": 50, "price": 10 }`                              |
| PUT    | `/supplies/:id`         | Atualiza                                                                      |
| DELETE | `/supplies/:id`         | Remove                                                                        |
| GET    | `/prints`               | Lista impressões, mais recentes primeiro (`?status=orcamento\|concluida`)     |
| GET    | `/prints/:id`           | Busca uma impressão                                                           |
| POST   | `/prints`               | Cria e calcula; com `"status": "concluida"` já dá baixa no estoque            |
| POST   | `/prints/:id/complete`  | Marca como concluída e dá baixa                                               |
| PUT    | `/prints/:id`           | Edita e recalcula (estorna a baixa antiga e aplica a nova)                    |
| DELETE | `/prints/:id`           | Remove e devolve o material (`?restoreStock=false` não devolve)               |
| GET    | `/summary?month=AAAA-MM` | Painel do mês: vendas da Vitrine + encomendas, estoque pronto, insumos e alertas |
| GET    | `/brands`               | Marcas com materiais, tipos (Lite, Silk…) e tara do carretel                  |
| POST   | `/brands`               | Cria: `{ "name", "materials": [{ "material", "types" }] }` (nome repetido → 400) |
| PUT    | `/brands/:id`           | Edita; renomear atualiza o nome nos carretéis                                 |
| DELETE | `/brands/:id`           | Remove; os carretéis mantêm o nome, sem o vínculo                             |
| GET    | `/products`             | Catálogo (Vitrine): produtos ativos com as cores; `?all=true` inclui arquivados |
| POST   | `/products`             | Cria; sem cor vira "Padrão"; sem repasse usa 70% do preço                     |
| POST   | `/products/from-print/:printId` | Transforma uma impressão em produto (nome, foto, custo, preço e cores)  |
| PUT    | `/products/:id`         | Edita; as cores mantêm o id                                                   |
| DELETE | `/products/:id`         | Remove o produto (com movimentos de estoque, só arquivando)                   |
| GET    | `/locations`            | Locais de estoque (cria a unidade Matriz e Em análise na primeira vez)        |
| GET    | `/stock`                | Saldo de cada cor em cada local (`?productId=` filtra)                        |
| GET    | `/stock/movements`      | Histórico de movimentos, com quem já foi estornado (`?productId=`)            |
| POST   | `/stock/adjustments`    | Ajuste com motivo: `{ productId, variantId, direction: "in"|"out", quantity, reason }` |
| POST   | `/stock/movements/:id/reverse` | Estorna um ajuste manual                                               |
| GET    | `/sales?month=AAAA-MM`  | Vendas do mês, mais recentes primeiro (inclui as canceladas)                  |
| GET    | `/sales/:id`            | Uma venda com os itens e valores congelados                                   |
| POST   | `/sales`                | Venda direta da Matriz; sem estoque responde 409 (reenviar com `confirmMissingStock`) |
| POST   | `/sales/:id/cancel`     | Cancela com motivo: status cancelada e estorno dos movimentos                 |
| GET    | `/reports?from=AAAA-MM&to=AAAA-MM&stalledDays=60` | Mais vendidos, mês a mês, perdas, produtos parados e valor parado por local |
| GET    | `/partners`             | Parceiros, a Matriz primeiro (criada na primeira vez); `?all=true` inclui os arquivados |
| POST   | `/partners`             | Cadastra parceiro com contato e endereço |
| PUT    | `/partners/:id`         | Edita; `archived: true` arquiva (só sem expositores) |
| DELETE | `/partners/:id`         | Exclui parceiro que nunca teve expositor |
| GET    | `/displays`             | Expositores com parceiro, peças de cada cor e valor a custo e a preço de venda |
| GET    | `/displays/:id/history` | Contagens e movimentos do expositor |
| POST   | `/displays`             | Cadastra expositor (com local de estoque próprio); sem parceiro, fica com a Matriz |
| PUT    | `/displays/:id`         | Nome, foto e observações |
| DELETE | `/displays/:id`         | Exclui (sem histórico) ou arquiva (vazio) |
| POST   | `/displays/:id/stock`   | `add` sai da Matriz para o expositor, `remove` volta para a Matriz; 409 se faltar na Matriz (`confirmMissingStock` grava ajuste) |
| POST   | `/displays/:id/transfer`| Passa peças para outro expositor (`toDisplayId`, `items`) |
| POST   | `/displays/:id/assign`  | Muda de parceiro; com peças, 409 `needsCount` sem contagem nas últimas 24 h |
| POST   | `/displays/:id/counts`  | Contagem: o que faltou vira venda direta (Matriz) ou consignada (parceiro, pelo repasse) |
| GET    | `/uploads/status`       | `{ "enabled", "maxBytes" }`: se o envio ao ImgBB está configurado             |
| POST   | `/uploads/image`        | `{ "image": "data:image/...;base64,...", "name" }` → `{ "url", "thumbUrl" }`  |


## Autor

- **Guilherme Amaral**: [Perfil](https://github.com/Guimrl)
