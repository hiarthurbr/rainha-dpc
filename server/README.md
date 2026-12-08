# Servidor de gestão Rainha DPC

API HTTPS e painel web para gerenciar os aparelhos inscritos pelo DPC. Usa Node.js 22+ com SQLite embutido (`node:sqlite`), sem framework de servidor e sem etapa de build no painel.

## Início rápido (desenvolvimento)

```bash
cd server
npm ci
npm run gen-keys                       # cria data/policy-signing-key.pem e imprime DPC_POLICY_PUBLIC_KEY
ADMIN_PASSWORD='uma senha longa, com 12+ caracteres' npm run create-admin -- admin
PUBLIC_URL=https://localhost:8443 SECURE_COOKIES=false PORT=8080 npm start
```

Abra `http://localhost:8080` e entre com o administrador criado. Em produção, **não** use `SECURE_COOKIES=false`.

Use `npm test` para rodar os testes (unidade e ponta a ponta com servidor real).

## Configuração

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `8080` | Porta HTTP(S). |
| `HOST` | `0.0.0.0` | Interface de escuta. |
| `DATA_DIR` | `./data` | Banco SQLite, APKs e chave de assinatura. |
| `DATABASE_FILE` | `$DATA_DIR/dpc.sqlite` | Caminho do banco. |
| `POLICY_SIGNING_KEY_FILE` | `$DATA_DIR/policy-signing-key.pem` | Chave privada ECDSA P-256 que assina as políticas. |
| `PUBLIC_URL` | — | URL pública HTTPS deste servidor. Vai dentro do QR de enrollment. |
| `TLS_CERT_FILE` / `TLS_KEY_FILE` | — | Certificado e chave para HTTPS direto (devem ser usados juntos). |
| `SECURE_COOKIES` | `true` | Cookies de sessão com `Secure`. Só desligue em desenvolvimento local. |
| `SESSION_HOURS` | `8` | Validade da sessão do painel. |
| `MAX_APK_BYTES` | `314572800` (300 MiB) | Tamanho máximo de um APK enviado. |

O servidor **não inicia** sem a chave de assinatura: sem ela, nenhum aparelho conseguiria verificar políticas. Gere-a com `npm run gen-keys`.

### Produção

- Sirva o servidor atrás de um proxy HTTPS (Caddy, nginx, Traefik) ou defina `TLS_CERT_FILE`/`TLS_KEY_FILE`. Aparelhos recusam HTTP.
- Defina `PUBLIC_URL` com a mesma URL pública que o APK usará para falar com o servidor.
- Faça backup de `DATA_DIR` (banco, APKs e **chave de assinatura**). Perder a chave obriga a gerar um novo APK com outra chave pública e reprovisionar os aparelhos.
- Mantenha um único processo: o limitador de tentativas de login fica em memória.

### Docker

```bash
docker build -t rainha-dpc-server -f server/Dockerfile server
docker run -d --name dpc -p 8080:8080 -v dpc-data:/data \
  -e PUBLIC_URL=https://dpc.exemplo.com \
  rainha-dpc-server
```

Gere as chaves e crie o administrador dentro do container, uma vez:

```bash
docker exec -it dpc node src/cli.js gen-keys
docker exec -it dpc node src/cli.js create-admin admin   # pede a senha no terminal
```

Para automação, passe a senha por `ADMIN_PASSWORD` ou pelo stdin, nunca como argumento de linha de comando.

## Painel

| Página | Para que serve |
|---|---|
| **Visão geral** | Totais da frota (online, offline, política pendente, alterações locais), contatos e atividade recentes. |
| **Dispositivos** | Lista, perfil, estado online/offline, política em dia ou pendente. |
| **Dispositivo** | Nome, perfil, status reportado, comandos (sincronizar, bloquear, reiniciar, instalar/desinstalar app, redefinir senha local), override, política efetiva, apps instalados e histórico. |
| **Perfis** | Políticas com nome (ex.: "Caixa", "Estoque") que vários aparelhos seguem. Aparelhos sem perfil seguem a política global. |
| **Enrollment** | Gera QR de provisionamento (token de uso único, com o perfil que o aparelho vai seguir), lista e revoga tokens, e configura o release do DPC (URL do APK, checksum do certificado, URL do servidor). |
| **Política global** | Política dos aparelhos sem perfil: apps permitidos, bloqueios, modo quiosque, Chrome e intervalo de check-in. |
| **Aplicativos** | Catálogo de APKs (upload com cálculo de SHA-256). |
| **Auditoria** | Ações administrativas e enrollments. |

O checksum do certificado de assinatura para o campo *Release do DPC* é o valor `Android provisioning certificate SHA-256 checksum` impresso no resumo do job da CI. Também pode ser obtido com `apksigner verify --print-certs app-release.apk` e convertido para Base64 URL-safe sem padding.

### Perfis, política global e override

A política efetiva de um aparelho é calculada em camadas: a **base** é a política do perfil do aparelho (ou a política global, se ele não tiver perfil), e o **override** do aparelho é aplicado por cima. Editar um perfil gera uma nova revisão e só os aparelhos desse perfil recebem a mudança; editar a política global só afeta os aparelhos sem perfil.

Um perfil novo começa como cópia da política global. Não é possível excluir um perfil enquanto houver aparelhos nele; ao excluir, os enrollments pendentes que apontam para ele são revogados.

## Modelo de dados e de segurança

- **Admins:** senha com scrypt; sessão em cookie `HttpOnly`, `SameSite=Strict`, com token CSRF exigido em toda requisição que altera dados. Cinco falhas de login para o mesmo usuário e IP bloqueiam novas tentativas por 15 minutos (janela deslizante a partir da primeira falha).
- **Tokens de dispositivo:** 256 bits aleatórios, guardados apenas como SHA-256. Aposentar um aparelho revoga o token.
- **Tokens de enrollment:** uso único, com validade (1 a 168 h), guardados como hash e exibidos uma única vez.
- **Políticas:** validadas com lista de campos fechada (campos desconhecidos são erro), assinadas em ECDSA P-256 (DER), e enviadas como o texto exato assinado.
- **APKs:** armazenados por SHA-256; o aparelho confere tamanho e hash antes de instalar.
- **Auditoria:** cada alteração administrativa grava quem, o quê e quando.

## API

Painel (cookie de sessão + `x-csrf-token` nas alterações):

- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET|PUT /api/policy`
- `GET /api/summary`
- `GET|POST /api/profiles`, `GET|PUT|DELETE /api/profiles/:id`
- `GET|PUT /api/settings/dpc-release`
- `GET /api/enrollments`, `POST /api/enrollments` (aceita `profileId`), `DELETE /api/enrollments/:id`
- `GET /api/devices`, `GET|PATCH|DELETE /api/devices/:id`, `PUT /api/devices/:id/profile`, `PUT /api/devices/:id/override`
- `GET|POST /api/devices/:id/commands`
- `GET /api/apps`, `POST /api/apps?packageName=…` (corpo = APK), `DELETE /api/apps/:id`
- `GET /api/audit`

Aparelhos (`Authorization: Bearer <token>` exceto no enrollment):

- `POST /api/v1/enroll` — troca o token do QR pelo token do dispositivo e devolve a política assinada.
- `POST /api/v1/checkin` — envia status, pacotes instalados e resultados de comandos; recebe política (se mudou) e novos comandos.
- `GET /api/v1/apks/:sha256` — download de APK do catálogo.

Tipos de comando: `install_app`, `uninstall_app`, `reboot`, `lock_now`, `sync`, `reset_local_password`.

Um comando fica `pending` até o próximo check-in, passa a `sent` quando entregue e a `succeeded`/`failed` quando o aparelho informa o resultado. Comandos `sent` sem resultado após 10 minutos são entregues de novo.

## Solução de problemas

- **"Policy signing key not found"**: rode `npm run gen-keys` no mesmo `DATA_DIR`.
- **Aparelho não aparece como online**: online = último contato há menos de 60 minutos. Verifique a conexão e se a URL do APK/servidor é HTTPS acessível pelo aparelho.
- **"Política com assinatura inválida"** no aparelho: o APK foi compilado com outra chave pública. Recompile com a `DPC_POLICY_PUBLIC_KEY` desta instalação.
- **QR retorna 409 "release settings incomplete"**: preencha o release do DPC na página Enrollment.
