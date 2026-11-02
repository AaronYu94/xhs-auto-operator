import type { ConversationSlots } from '../../../core/types.ts';
import { detectConversationIntents } from './nlu.ts';

/** Conservative topic routing; unmatched customer questions stay explicit open work. */
const TOPICS: readonly [string, RegExp][] = [
  ['warranty', /质保|保修|warranty/i],
  ['charging', /充电|家充|charging/i],
  ['configuration', /配置|空间|座椅|后排|续航|电池容量|马力|动力|尺寸|configuration/i],
  ['service', /保养|维修|售后|service/i],
  ['appointment_process', /预约流程|怎么预约|如何预约|试驾流程/],
];
const STRUCTURED: Record<string, string> = {
  price_query: 'price', inventory_query: 'inventory', finance_query: 'finance', lease_query: 'lease', trade_in: 'trade_in', model_comparison: 'highlights',
};

export function questionsIn(text: string): { kind: string; text: string }[] {
  const out: { kind: string; text: string }[] = [];
  for (const clause of text.split(/(?<=[。！？!?；;\n])/).map(s => s.trim()).filter(Boolean)) {
    const kinds = new Set<string>();
    const { intents } = detectConversationIntents(clause);
    for (const intent of intents) if (STRUCTURED[intent]) kinds.add(STRUCTURED[intent]);
    for (const [topic, re] of TOPICS) if (re.test(clause) && /[?？]|吗|么|呢|如何|怎么|怎样|怎么样|多少|多久|能否|是否|想了解|介绍|what|how|can/i.test(clause)) kinds.add(topic);
    // Avoid treating contact-only or preference-only statements as unanswered questions.
    if (!kinds.size && /[?？]|吗|么|呢|什么|如何|怎么|怎样|多少|多久|能否|是否|what|how/i.test(clause)) kinds.add('unknown');
    for (const kind of kinds) out.push({ kind, text: clause });
  }
  if (!out.length && /[?？]/.test(text) && !/^(?:好的|好|谢谢|收到)[!！。?？]*$/.test(text.trim())) out.push({ kind: 'unknown', text: text.trim() });
  return out;
}

/** Rebuild applicability using CURRENT customer context at generation and at every approval/send. */
export function knowledgeContext(slots: ConversationSlots) {
  return {
    ...(slots.brand ? { brand: slots.brand } : {}),
    ...(slots.model ? { model: slots.model } : {}),
    ...(slots.model_year ? { model_year: slots.model_year } : {}),
    ...(slots.trim ? { trim: slots.trim } : {}),
    ...(slots.location ? { region: slots.location } : {}),
  };
}
