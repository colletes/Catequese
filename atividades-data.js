/* Dados do Caderno de Atividades — Etapa 1 • Ano A • Bloco 1 (Querigma) */

window.ATIVIDADES_DATA = {
  etapa: 'Etapa 1 • Ano A — Eucaristia 1 (7–8 anos)',
  bloco: 'Bloco 1: Querigma',
  santuario: 'Santuário do Imaculado Coração de Maria',

  palette: [
    '#e53935', '#f06292', '#ff8f00', '#fdd835', '#7cb342',
    '#2e7d32', '#26c6da', '#1e88e5', '#5e35b1', '#8e24aa',
    '#a16a3f', '#6d4c41', '#f5cba7', '#90a4ae', '#37474f',
    '#ffffff'
  ],

  textColors: [
    '#4a2e6d', '#e53935', '#1e88e5', '#2e7d32', '#e3a72f', '#d81b60', '#2e2440'
  ],

  textStamps: [
    'Jesus me ama!',
    'Obrigado, Jesus!',
    'Sou filho(a) amado(a)!',
    'Jesus é meu Bom Pastor',
    'Meu coração é terra boa',
    'Jesus é meu Tesouro',
    'Amém!'
  ],

  stickerCategories: [
    {
      id: 'fe',
      label: 'Fé & Jesus',
      items: ['✝️', '🙏', '❤️', '💖', '📖', '🕊️', '⛪', '👑', '🕯️', '😇', '🌟', '✨']
    },
    {
      id: 'natureza',
      label: 'Natureza',
      items: ['🐑', '🌱', '🌻', '🌷', '🌼', '🌿', '🌳', '🌈', '☀️', '☁️', '🦋', '🕊️']
    },
    {
      id: 'familia',
      label: 'Partilha',
      items: ['👨‍👩‍👧‍👦', '🤝', '🫂', '🧺', '🍞', '🥖', '🎁', '💎', '🪙', '🏠', '🎶', '😊']
    },
    {
      id: 'festa',
      label: 'Alegria',
      items: ['⭐', '💫', '🎉', '🎈', '💜', '💛', '🩷', '💙', '💚', '🧡', '🎀', '🏆']
    }
  ],

  frames: [
    { id: 'none', name: 'Sem moldura', preview: 'border: 2px dashed #d9cbeb;' },
    { id: 'quaresma', name: 'Quaresma Dourada', preview: 'border: 6px solid #5d3b8a; outline: 2px solid #e3a72f; outline-offset: -4px;' },
    { id: 'estrelas', name: 'Estrelinhas', preview: 'border: 6px double #e3a72f; background: #fffdf5;' },
    { id: 'jardim', name: 'Terra Boa', preview: 'border: 6px solid #4d9a55; background: #f6fcf4;' },
    { id: 'cartao', name: 'Cartão ICM', preview: 'border: 5px solid #4a2e6d; border-bottom-width: 14px;' }
  ],

  encounters: [
    {
      id: 'enc01',
      numero: '01',
      data: '20/02/2027',
      titulo: 'Acolhida na Casa de Jesus',
      subtitulo: 'Jesus me conhece pelo nome e me abraça',
      escritura: 'Mc 10, 13–16',
      versiculo: '“Deixai vir a mim as crianças...”',
      fraseAncora: 'Jesus me conhece pelo nome e me abraça na Sua casa!',
      corTema: '#6a4699',
      imagem: 'acervo/etapa1-anoA/bloco1-querigma/ilustracoes/enc01_jesus_criancas.png',
      promptColorir: 'Pinte Jesus acolhendo as crianças! Use o balde mágico ou os pincéis e coloque seu nome no desenho.',
      promptLivre: 'Desenhe você bem feliz perto de Jesus e dos seus novos amigos da catequese! Cole adesivos de coração e estrelas.',
      missao: {
        titulo: 'Missão em Família • Encontro 01',
        resumo: 'No primeiro sábado descobrimos que a Igreja é a nossa grande casa de família e que estamos vivendo a Quaresma (cor roxa), um tempo de preparar o coração para a Páscoa.',
        passos: [
          'Mostre para o papai e a mamãe o seu desenho colorido e conte o que você mais gostou na catequese.',
          'Rezem juntos a oração abaixo, colocando a mão no coração.',
          'Lembrete do Gesto Solidário: no próximo sábado, trazer 1 alimento não perecível (arroz, feijão, macarrão ou leite) para a Cesta da Partilha dos Vicentinos.'
        ],
        perguntas: [
          'O que deixa a nossa casa ainda mais parecida com a casa de Jesus?',
          'Que amigo(a) novo(a) você conheceu ou quer conhecer na catequese?'
        ],
        oracao: '“Obrigado, Jesus, porque o Senhor me chamou pelo meu nome para a catequese. Abençoa a minha família, os meus novos amigos e os meus catequistas. Quero ser Teu amigo para sempre. Amém!”'
      }
    },
    {
      id: 'enc02',
      numero: '02',
      data: '27/02/2027',
      titulo: 'O Amor de Deus Pai',
      subtitulo: 'EESA & Cesta da Partilha Fraterna',
      escritura: '1Jo 4, 9–10 • Is 43, 1',
      versiculo: '“Nisto se manifestou o amor de Deus...”',
      fraseAncora: 'Deus Pai me ama primeiro, me ama do jeito que eu sou e nunca me abandona!',
      corTema: '#d85a7a',
      imagem: 'acervo/etapa1-anoA/bloco1-querigma/ilustracoes/enc02_amor_pai_partilha.png',
      promptColorir: 'Pinte com muito carinho a cena do amor de Deus Pai e da partilha! Que tal usar o glitter dourado nos corações?',
      promptLivre: 'Desenhe um grande presente de amor de Deus Pai para você e uma forma bonita de dividir com quem precisa!',
      missao: {
        titulo: 'Missão em Família • Encontro 02',
        resumo: 'Vivemos um encontro especial com a equipe da EESA celebrando o amor gratuito de Deus Pai e o nosso Gesto Solidário da Cesta da Partilha Fraterna.',
        passos: [
          'Dê um abraço bem forte em alguém da sua família e diga: “Deus Pai ama você e eu também!”',
          'Escolham juntos uma boa ação para fazer nesta semana (ajudar a arrumar a mesa, emprestar um brinquedo ou consolar alguém).',
          'Rezem juntos o Pai-Nosso e uma Ave-Maria agradecendo pelo amor de Deus.'
        ],
        perguntas: [
          'Em que momentos você percebe que Deus Pai está cuidando da nossa família?',
          'Como ficou seu coração quando partilhamos alimentos com os irmãos que precisam?'
        ],
        oracao: '“Deus Pai querido, obrigado porque o Senhor me ama antes de tudo e nunca me abandona. Ajuda-me a dividir o meu sorriso e o que eu tenho com os meus irmãos. Amém!”'
      }
    },
    {
      id: 'enc03',
      numero: '03',
      data: '06/03/2027',
      titulo: 'Jesus, o Bom Pastor',
      subtitulo: 'Parábola da Ovelha Perdida',
      escritura: 'Lc 15, 1–7 • Jo 10, 14',
      versiculo: '“Eu sou o Bom Pastor; conheço as minhas ovelhas.”',
      fraseAncora: 'Jesus é o meu Bom Pastor: Ele sabe o meu nome e me carrega nos ombros!',
      corTema: '#2d8f82',
      imagem: 'acervo/etapa1-anoA/bloco1-querigma/ilustracoes/enc03_bom_pastor_ovelha.png',
      promptColorir: 'Pinte Jesus Bom Pastor carregando a ovelhinha! Use os adesivos de ovelhinha e coração para deixar tudo fofinho.',
      promptLivre: 'Desenhe um campo bem verde com flores, nuvens e Jesus cuidando de você como uma ovelhinha muito amada!',
      missao: {
        titulo: 'Missão em Família • Encontro 03',
        resumo: 'Ouvimos a história do pastor que deixou as 99 ovelhas seguras para procurar a única que havia se perdido — e fez uma grande festa quando a encontrou!',
        passos: [
          'Na hora do lanche ou do jantar, conte para os seus pais a história da Ovelha Perdida com as suas palavras.',
          'Pergunte aos seus pais se eles já sentiram o cuidado de Jesus em algum momento difícil.',
          'Escreva ou cole o seu nome em um desenho de ovelhinha aqui no caderno.'
        ],
        perguntas: [
          'Como a ovelhinha se sentiu quando ouviu a voz do Bom Pastor?',
          'Como podemos ouvir a voz de Jesus em casa e na escola nesta semana?'
        ],
        oracao: '“Jesus, meu Bom Pastor, obrigado porque o Senhor conhece o meu nome e nunca desiste de mim. Guia os meus passos no bem e cuida da minha família. Amém!”'
      }
    },
    {
      id: 'enc04',
      numero: '04',
      data: '13/03/2027',
      titulo: 'Semeador e Tesouro Escondido',
      subtitulo: 'Preparação para a Entrega da Bíblia',
      escritura: 'Mt 13, 1–9 • Mt 13, 44',
      versiculo: '“O Reino dos Céus é como um tesouro escondido num campo...”',
      fraseAncora: 'Jesus é o meu maior Tesouro e o meu coração é terra boa para a Sua Palavra!',
      corTema: '#c98f1b',
      imagem: 'acervo/etapa1-anoA/bloco1-querigma/ilustracoes/enc04_semeador_tesouro.png',
      promptColorir: 'Pinte o Semeador e o Baú do Tesouro com a Bíblia Sagrada! Use o arco-íris e o glitter para fazer o tesouro brilhar!',
      promptLivre: 'Desenhe uma flor ou árvore crescendo no seu coração (“terra boa”) cheia de frutos bonitos: paz, amor, amizade e obediência!',
      missao: {
        titulo: 'Missão em Família • Encontro 04',
        resumo: 'Encerramos o Bloco do Querigma descobrindo que Jesus é o maior Tesouro e nos preparando para o Rito de Entrega da Palavra de Deus na Missa das 17h!',
        passos: [
          'Se recebeu a sementinha na sala, cuide dela todos os dias colocando um pouquinho de água e luz do sol.',
          'Preparem a Bíblia da criança (identificada com o nome) para o Rito de Entrega da Palavra de Deus na Missa de sábado às 17h.',
          'Ensaiem em família a resposta alegre que daremos ao padre: “SIM, QUEREMOS!”'
        ],
        perguntas: [
          'Que “fruto bonito” você quer fazer crescer no seu coração nesta Quaresma?',
          'Onde vamos guardar a nossa Bíblia em casa para rezar juntos?'
        ],
        oracao: '“Jesus, meu maior Tesouro, faz do meu coração uma terra bem fofinha e boa para guardar a Tua Palavra. Obrigado por caminhar comigo na catequese! Amém!”'
      }
    }
  ]
};
