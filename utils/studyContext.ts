import { DetectedRegion, StudyPromptKind, StudyPromptOption, StudyVocab, TargetLang, TranslationResult } from '../types';

export interface TranslatedContextEntry {
  id: string;
  label: string;
  japanese?: string;
  reading?: string;
  detail?: string;
  region?: DetectedRegion;
}

export interface ResolvedStudyContext {
  scene: string;
  register?: string;
  vocab: StudyVocab[];
  prompts: StudyPromptOption[];
  entries: TranslatedContextEntry[];
}

function truncate(s: string, max = 36): string {
  const clean = s.trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function findMatchingRegion(japanese: string | undefined, regions: DetectedRegion[]): DetectedRegion | undefined {
  if (!japanese || regions.length === 0) return undefined;
  const target = japanese.trim();
  return (
    regions.find((r) => r.japanese === target) ||
    regions.find((r) => r.japanese.includes(target) || target.includes(r.japanese))
  );
}

/**
 * Build a rich, item-specific educational context for the tutor chat.
 * Uses server-generated `result.study` when present and synthesizes tailored
 * options for all older captures in Firestore so every item gets grounded study tools.
 */
export function resolveStudyContext(result: TranslationResult, targetLang: TargetLang): ResolvedStudyContext {
  const regions = result.regions || [];
  const entries: TranslatedContextEntry[] = [];

  if (result.format === 'list') {
    (result.items || []).slice(0, 12).forEach((item, idx) => {
      entries.push({
        id: `e-list-${idx}`,
        label: item.translation,
        japanese: item.original,
        reading: item.reading,
        region: findMatchingRegion(item.original, regions),
      });
    });
  } else if (result.format === 'keyvalue') {
    (result.pairs || []).slice(0, 12).forEach((pair, idx) => {
      entries.push({
        id: `e-kv-${idx}`,
        label: `${pair.key}: ${pair.value}`,
        japanese: pair.original,
        reading: pair.reading,
        region: findMatchingRegion(pair.original, regions),
      });
    });
  } else if (result.format === 'table') {
    const headers = result.table?.headers || [];
    (result.table?.rows || []).slice(0, 8).forEach((row, idx) => {
      entries.push({
        id: `e-tbl-${idx}`,
        label: row.filter(Boolean).join(' · '),
        detail: headers.length ? headers.join(' | ') : undefined,
      });
    });
  } else if (result.format === 'text') {
    entries.push({
      id: 'e-text-0',
      label: result.text || '',
      japanese: result.original || result.rawJapanese,
      reading: result.reading,
      region: regions[0],
    });
  }

  // Vocab: prefer model-extracted study vocab, otherwise derive from detected regions or items.
  const vocab: StudyVocab[] = [];
  const seenJp = new Set<string>();
  const pushVocab = (v: StudyVocab) => {
    const jp = v.japanese.trim();
    if (!jp || seenJp.has(jp) || vocab.length >= 6) return;
    seenJp.add(jp);
    vocab.push({ ...v, japanese: jp });
  };

  result.study?.vocab?.forEach(pushVocab);
  regions.forEach((r) =>
    pushVocab({ japanese: r.japanese, reading: r.reading, meaning: r.translation })
  );
  if (result.format === 'list') {
    result.items?.forEach((i) => {
      if (i.original) pushVocab({ japanese: i.original, reading: i.reading, meaning: i.translation });
    });
  } else if (result.format === 'keyvalue') {
    result.pairs?.forEach((p) => {
      if (p.original) pushVocab({ japanese: p.original, reading: p.reading, meaning: `${p.key}: ${p.value}` });
    });
  } else if (result.format === 'text' && (result.original || result.rawJapanese)) {
    pushVocab({
      japanese: result.original || result.rawJapanese!,
      reading: result.reading,
      meaning: truncate(result.text || '', 48),
    });
  }

  const defaultScene =
    result.study?.scene ||
    result.title ||
    (targetLang === 'pt'
      ? result.format === 'list'
        ? 'Itens / cardápio'
        : result.format === 'table'
          ? 'Tabela / horários'
          : result.format === 'keyvalue'
            ? 'Rótulo / detalhes'
            : 'Texto capturado'
      : result.format === 'list'
        ? 'Menu / items'
        : result.format === 'table'
          ? 'Schedule / table'
          : result.format === 'keyvalue'
            ? 'Form / label'
            : 'Captured sign');

  // Prompts: start with model-generated item-specific prompts, then top up with tailored fallbacks.
  const prompts: StudyPromptOption[] = [];
  const seenLabels = new Set<string>();
  const hasKind = (k: StudyPromptKind) => prompts.some((p) => p.kind === k);
  const addPrompt = (opt: StudyPromptOption) => {
    const key = opt.label.toLowerCase();
    if (seenLabels.has(key) || prompts.length >= 6) return;
    seenLabels.add(key);
    prompts.push(opt);
  };

  result.study?.prompts?.forEach(addPrompt);

  const topic = truncate(result.title || entries[0]?.label || defaultScene, 28);
  const firstJp = vocab[0]?.japanese;
  const firstItem = entries[0]?.label ? truncate(entries[0].label, 24) : topic;

  if (targetLang === 'pt') {
    if (!hasKind('kanji')) {
      addPrompt({
        label: firstJp ? `Kanjis de ${truncate(firstJp, 12)}` : `Kanjis de ${truncate(topic, 16)}`,
        prompt: firstJp
          ? `Destaque "${firstJp}" na foto com highlight_region e quebre cada kanji, sua leitura em romaji e significado usando show_study_card.`
          : `Destaque os kanjis mais importantes de "${topic}" na foto e faça um breakdown com leitura e significado.`,
        kind: 'kanji',
      });
    }
    if (!hasKind('dialogue')) {
      addPrompt({
        label:
          result.format === 'list'
            ? `Pedir "${truncate(firstItem, 18)}"`
            : result.format === 'table'
              ? `Perguntar sobre ${truncate(topic, 14)}`
              : `Praticar diálogo aqui`,
        prompt:
          result.format === 'list'
            ? `Vamos praticar um diálogo real usando "${topic}" (por exemplo pedindo "${firstItem}"). Mostre as falas em show_study_card e faça o papel do atendente, uma fala por vez.`
            : `Monte um diálogo prático e natural que eu usaria nesta situação de "${topic}". Mostre a estrutura no show_study_card e vamos praticar uma fala por vez.`,
        kind: 'dialogue',
      });
    }
    if (!hasKind('grammar')) {
      addPrompt({
        label: `Gramática e polidez`,
        prompt: `Explique a estrutura gramatical, partículas e nível de formalidade presentes em "${topic}", mostrando os blocos principais no show_study_card.`,
        kind: 'grammar',
      });
    }
    if (!hasKind('culture')) {
      addPrompt({
        label: `Contexto e uso no Japão`,
        prompt: `Qual é o contexto cultural e prático de "${topic}" no dia a dia no Japão? Existe alguma etiqueta ou expressão relacionada que eu deveria saber?`,
        kind: 'culture',
      });
    }
    if (!hasKind('quiz')) {
      addPrompt({
        label: `Quiz rápido desta foto`,
        prompt: `Faça um quiz rápido e interativo de 3 perguntas sobre as palavras e significados de "${topic}" (uma pergunta por vez, esperando minha resposta).`,
        kind: 'quiz',
      });
    }
  } else {
    if (!hasKind('kanji')) {
      addPrompt({
        label: firstJp ? `Kanji in ${truncate(firstJp, 12)}` : `Key kanji here`,
        prompt: firstJp
          ? `Highlight "${firstJp}" on the photo with highlight_region and break down each kanji, its romaji reading, and meaning with show_study_card.`
          : `Highlight the key kanji in "${topic}" on the photo and show a word-by-word breakdown with readings and meanings.`,
        kind: 'kanji',
      });
    }
    if (!hasKind('dialogue')) {
      addPrompt({
        label:
          result.format === 'list'
            ? `Order "${truncate(firstItem, 18)}"`
            : `Practice real dialogue`,
        prompt:
          result.format === 'list'
            ? `Let's roleplay ordering from "${topic}" (for example "${firstItem}"). Show the lines in show_study_card and play the staff member, one line at a time.`
            : `Build a practical dialogue I could actually use in this "${topic}" situation. Show the lines in show_study_card and practice one turn at a time.`,
        kind: 'dialogue',
      });
    }
    if (!hasKind('grammar')) {
      addPrompt({
        label: `Grammar & politeness`,
        prompt: `Explain the grammar patterns, particles, and politeness level used in "${topic}", displaying the breakdown in show_study_card.`,
        kind: 'grammar',
      });
    }
    if (!hasKind('culture')) {
      addPrompt({
        label: `Cultural context`,
        prompt: `What is the cultural or practical context of "${topic}" in Japan, and what related phrases should I know?`,
        kind: 'culture',
      });
    }
    if (!hasKind('quiz')) {
      addPrompt({
        label: `Quick quiz on this`,
        prompt: `Give me an interactive 3-question quiz testing me on the words and meanings from "${topic}", one question at a time.`,
        kind: 'quiz',
      });
    }
  }

  return {
    scene: defaultScene,
    register: result.study?.register,
    vocab,
    prompts,
    entries,
  };
}
