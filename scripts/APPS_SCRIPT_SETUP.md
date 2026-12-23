# Configuração do Backend Google Apps Script (Google Drive + E-mails OTP)

Este guia ativa o armazenamento seguro de documentos no Google Drive da conta `catequeseparoquialicm@gmail.com` sem custos adicionais.

## Passo a Passo (2 minutos)

1. Acesse [https://script.google.com](https://script.google.com) logado na conta **`catequeseparoquialicm@gmail.com`**.
2. Clique em **Novo projeto** e dê o nome: `Catequese ICM - Documentos Proxy`.
3. Apague o conteúdo padrão de `Código.gs` e cole todo o código de [`scripts/apps-script-documentos.gs`](./apps-script-documentos.gs).
4. Clique no ícone de disquete (**Salvar**).
5. Clique em **Implantar** → **Nova implantação**.
6. Em **Selecionar tipo**, clique na engrenagem e escolha **App da Web**:
   - **Descrição:** `v1 - Proxy Documentos & OTP`
   - **Executar como:** `Eu (catequeseparoquialicm@gmail.com)`
   - **Quem pode acessar:** `Qualquer pessoa` *(a segurança é garantida no servidor via validação do Firebase ID Token + RBAC para ações internas e OTP para famílias)*
7. Clique em **Implantar**, autorize as permissões solicitadas (Google Drive e envio de e-mail) e copie a **URL do App da Web** (termina em `/exec`).
8. Na plataforma da Catequese (logado como **Master Admin**, **Coordenação Geral** ou **Vice Geral**), abra **📄 Documentos & Inscrições → ⚙️ Configurar Inscrições**, cole a URL no campo **URL do Proxy Google Apps Script** e clique em **Testar Conexão e Salvar**.

## Estrutura criada automaticamente no Google Drive

```
Catequese_Documentos/
  └── 2027-1/
      └── Crisma_Adultos/
          ├── Documento_Identificacao/
          │   └── Maria_Silva_Documento_Identificacao_2027-1.pdf
          ├── Comprovante_Residencia/
          ├── Certidao_Batismo/
          ├── Certidao_Primeira_Comunhao/
          ├── Comprovante_Pagamento/
          └── Certidao_Casamento/
```
