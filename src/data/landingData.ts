export interface PointPackagePreview {
  id: string;
  pontos: number;
  bonus: number;
  valorBRL: number;
  destaque: string;
  descricao: string;
}

export interface PaymentMethodInfo {
  id: 'pix' | 'debito' | 'credito';
  titulo: string;
  subtitulo: string;
  prazo: string;
  parcelas: string;
  descricao: string;
  detalhes: string[];
}

export interface FaqItem {
  id: string;
  pergunta: string;
  resposta: string;
}

export const INSTITUTIONAL_INFO = {
  brandName: 'Vortex Pagamentos & VTXMais',
  cnpj: '53.834.080/0001-47',
  razaoSocial: 'Vórtex Consultoria Ltda',
  email: 'vtxpag@gmail.com',
  telefone: '(31) 4003-8290',
  whatsappDisplay: '(31) 98420-3100',
  enderecoLinha1: 'Avenida Getúlio Vargas 671',
  enderecoLinha2: 'Sala 500 - Anexo 174 - Savassi',
  enderecoLinha3: 'Belo Horizonte - MG 30112-021',
  endereco:
    'Avenida Getúlio Vargas 671, Sala 500 - Anexo 174 - Savassi · Belo Horizonte - MG 30112-021',
};

export const HERO_PROOF_STRIP = [
  { label: 'Liquidação Pix', value: 'Aprovação em segundos' },
  { label: 'Cartão de Crédito', value: 'Parcelamento em até 12x' },
  { label: 'Cadastro Único', value: 'Código fixo VTX-000001' },
  { label: 'Rede VTXMais', value: 'Troca direta em parceiros' },
];

export const VORTEX_CAPABILITIES = [
  {
    numero: '01',
    titulo: 'Recebimentos unificados sem fricção',
    descricao:
      'Centralize vendas via Pix, cartão de débito e cartão de crédito em um único fluxo de cobrança, com identificação automática do cliente e do parceiro recebedor.',
    metrica: 'Pix + Débito + Crédito em 12x',
  },
  {
    numero: '02',
    titulo: 'Identificação permanente pelo código VTX',
    descricao:
      'O cliente pagador preenche seus dados uma única vez. Nas compras seguintes, basta informar o código pessoal para pagar ou acumular pontos em segundos.',
    metrica: 'Menos de 20s nas recompras',
  },
  {
    numero: '03',
    titulo: 'Conciliação transparente para parceiros',
    descricao:
      'Cada empresa parceira conta com código exclusivo e taxas configuradas por modalidade, garantindo visibilidade clara do valor bruto, taxa aplicada e líquido.',
    metrica: 'Gestão completa por parceiro',
  },
];

export const VTX_PACKAGES_PREVIEW: PointPackagePreview[] = [
  {
    id: 'pkg-100',
    pontos: 100,
    bonus: 0,
    valorBRL: 10.0,
    destaque: 'Entrada',
    descricao: 'Ideal para experimentar trocas rápidas em cafés, serviços e conveniências parceiras.',
  },
  {
    id: 'pkg-500',
    pontos: 500,
    bonus: 50,
    valorBRL: 45.0,
    destaque: 'Mais escolhido',
    descricao: 'Economia imediata de 10% no valor unitário com 50 pontos bônus creditados na hora.',
  },
  {
    id: 'pkg-1000',
    pontos: 1000,
    bonus: 150,
    valorBRL: 80.0,
    destaque: 'Maior rendimento',
    descricao: 'Melhor custo por ponto para compras recorrentes e resgates de maior valor na rede.',
  },
];

export const HOW_IT_WORKS_STEPS = [
  {
    passo: '01',
    titulo: 'Cadastre-se uma única vez',
    descricao:
      'Informe nome completo, CPF ou CNPJ, e-mail e WhatsApp. Seus dados ficam protegidos no seu perfil de pagador para não precisar digitar tudo novamente.',
    exemplo: 'Cadastro rápido · Dados validados',
  },
  {
    passo: '02',
    titulo: 'Receba seu código VTX permanente',
    descricao:
      'Assim que concluir o cadastro, o sistema gera seu identificador único e sequencial, como VTX-000001, pronto para copiar ou enviar para seu WhatsApp.',
    exemplo: 'Seu identificador · VTX-000001',
  },
  {
    passo: '03',
    titulo: 'Pague parceiros ou compre pontos',
    descricao:
      'Nas próximas visitas, digite apenas seu código VTX para pagar produtos e serviços via Pix ou cartão, ou adquirir pacotes de pontos VTXMais com bônus.',
    exemplo: 'Pix, Débito, Crédito ou VTXMais',
  },
];

export const PAYMENT_METHODS: PaymentMethodInfo[] = [
  {
    id: 'pix',
    titulo: 'Pix Instantâneo',
    subtitulo: 'QR Code dinâmico e Copia e Cola',
    prazo: 'Confirmação em segundos',
    parcelas: 'À vista sem burocracia',
    descricao:
      'Gere o QR Code ou copie a chave Pix diretamente na tela de pagamento. A confirmação ocorre automaticamente para liberar produtos e pontos na hora.',
    detalhes: [
      'Disponível 24 horas por dia, incluindo fins de semana e feriados',
      'Copia e Cola com um toque no celular ou leitura por QR Code no desktop',
      'Comprovante digital imediato com envio por e-mail',
    ],
  },
  {
    id: 'debito',
    titulo: 'Cartão de Débito',
    subtitulo: 'Débito online com validação segura',
    prazo: 'Processamento em tempo real',
    parcelas: 'À vista direto na conta',
    descricao:
      'Aceite cartões de débito das principais bandeiras com autenticação segura e cálculo transparente da taxa da operação antes da confirmação.',
    detalhes: [
      'Visualização clara do valor bruto e valor final antes de pagar',
      'Integração preparada para adquirentes padrão de mercado',
      'Registro automático no histórico do cliente e do parceiro',
    ],
  },
  {
    id: 'credito',
    titulo: 'Cartão de Crédito',
    subtitulo: 'Parcelamento flexível até 12x',
    prazo: 'Aprovação online imediata',
    parcelas: 'De 1x até 12x',
    descricao:
      'Ofereça flexibilidade para compras de produtos, serviços ou pacotes VTXMais parcelando em até 12 vezes, com resumo completo das parcelas no checkout.',
    detalhes: [
      'Simulação transparente do valor de cada parcela antes de confirmar',
      'Suporte às principais bandeiras nacionais e internacionais',
      'Código de autorização registrado diretamente na transação',
    ],
  },
];

export const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'faq-1',
    pergunta: 'Preciso fazer cadastro toda vez que for pagar com a Vortex Pagamentos?',
    resposta:
      'Não. Você realiza o cadastro apenas na primeira vez e recebe um código permanente no formato VTX-000001. Em todas as compras futuras, basta digitar esse código para acessar o portal de pagamento diretamente.',
  },
  {
    id: 'faq-2',
    pergunta: 'O que é o VTXMais e onde posso utilizar meus pontos?',
    resposta:
      'O VTXMais é o programa de pontos integrado à Vortex Pagamentos. Você adquire pacotes de pontos com condições especiais e bônus exclusivos para trocar por produtos ou serviços nas empresas parceiras credenciadas.',
  },
  {
    id: 'faq-3',
    pergunta: 'Quais formas de pagamento estão disponíveis no portal?',
    resposta:
      'O portal aceita pagamentos via Pix (QR Code e Copia e Cola), Cartão de Débito e Cartão de Crédito com opção de parcelamento em até 12 vezes, exibindo sempre o resumo detalhado de taxas antes da finalização.',
  },
  {
    id: 'faq-4',
    pergunta: 'Como uma empresa se torna parceira recebedora da Vortex?',
    resposta:
      'Empresas interessadas podem entrar em contato pelo formulário abaixo ou pelos canais institucionais. Após o credenciamento administrativo, cada parceiro recebe um código exclusivo e taxas personalizadas para Pix, débito e crédito.',
  },
  {
    id: 'faq-5',
    pergunta: 'Como recebo o comprovante após concluir um pagamento ou compra de pontos?',
    resposta:
      'Imediatamente após a confirmação do pagamento, o sistema exibe o comprovante digital na tela com o código da transação e oferece opções para baixar em PDF ou encaminhar por e-mail.',
  },
];
