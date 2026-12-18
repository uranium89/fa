import type { ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const OTHER_OPTION = "Other (type custom answer)...";
const DONE_OPTION = "Done selecting";

const AskQuestionParams = Type.Object({
  question: Type.String({ description: "The single focused question to ask the user" }),
  options: Type.Array(Type.String(), {
    description: "Answer choices (put the recommended answer first, prefixed with '(Recommended)')",
  }),
  isMultiSelect: Type.Optional(
    Type.Boolean({ description: "Allow selecting multiple options before finishing" }),
  ),
});

export interface AskQuestionDetails {
  question: string;
  options: string[];
  answers: string[];
  cancelled: boolean;
}

async function promptCustomAnswer(ctx: ExtensionToolContext, title: string): Promise<string | undefined> {
  const custom = await ctx.ui.input(title, "Type your answer...");
  const trimmed = custom?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

async function runSingleSelect(
  ctx: ExtensionToolContext,
  question: string,
  options: string[],
): Promise<{ answers: string[]; cancelled: boolean }> {
  const choice = await ctx.ui.select(question, [...options, OTHER_OPTION]);
  if (choice === undefined) {
    return { answers: [], cancelled: true };
  }
  if (choice === OTHER_OPTION) {
    const custom = await promptCustomAnswer(ctx, question);
    return custom ? { answers: [custom], cancelled: false } : { answers: [], cancelled: true };
  }
  return { answers: [choice], cancelled: false };
}

async function runMultiSelect(
  ctx: ExtensionToolContext,
  question: string,
  options: string[],
): Promise<{ answers: string[]; cancelled: boolean }> {
  const selected = new Set<string>();
  const customAnswers: string[] = [];

  while (true) {
    const choices = options.map((opt) => (selected.has(opt) ? `[x] ${opt}` : `[ ] ${opt}`));
    choices.push(DONE_OPTION, OTHER_OPTION);

    const pick = await ctx.ui.select(`${question} (${selected.size + customAnswers.length} selected)`, choices);
    if (pick === undefined) {
      return { answers: [], cancelled: true };
    }
    if (pick === DONE_OPTION) {
      break;
    }
    if (pick === OTHER_OPTION) {
      const custom = await promptCustomAnswer(ctx, question);
      if (custom) customAnswers.push(custom);
      continue;
    }

    const stripped = pick.replace(/^\[[ x]\] /, "");
    if (selected.has(stripped)) {
      selected.delete(stripped);
    } else {
      selected.add(stripped);
    }
  }

  return {
    answers: [...options.filter((opt) => selected.has(opt)), ...customAnswers],
    cancelled: false,
  };
}

export function createAskQuestionTool(): ToolDefinition<typeof AskQuestionParams, AskQuestionDetails> {
  return {
    name: "ask_question",
    label: "Ask Question",
    description:
      "Ask the user a single focused multiple-choice question (with custom text fallback) during planning or /grill-me interviews.",
    promptSnippet: "ask_question: Ask the user one multiple-choice question with a (Recommended) first option",
    promptGuidelines: [
      "During /grill-me interviews, ask one question at a time with `ask_question`, placing `(Recommended)` on the first option.",
    ],
    parameters: AskQuestionParams,
    executionMode: "sequential",
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      if (!ctx.hasUI) {
        return {
          content: [
            {
              type: "text",
              text: "Interactive UI is not available (running in non-interactive mode). Ask the user in plain text instead.",
            },
          ],
          isError: true,
          details: {
            question: params.question,
            options: params.options,
            answers: [],
            cancelled: true,
          },
        };
      }

      if (params.options.length === 0) {
        const custom = await promptCustomAnswer(ctx, params.question);
        const answers = custom ? [custom] : [];
        return {
          content: [{ type: "text", text: custom ? `Answer: ${custom}` : "Question cancelled by user." }],
          details: {
            question: params.question,
            options: [],
            answers,
            cancelled: answers.length === 0,
          },
        };
      }

      const result = params.isMultiSelect
        ? await runMultiSelect(ctx, params.question, params.options)
        : await runSingleSelect(ctx, params.question, params.options);

      if (result.cancelled) {
        return {
          content: [{ type: "text", text: "Question cancelled by user." }],
          details: {
            question: params.question,
            options: params.options,
            answers: [],
            cancelled: true,
          },
        };
      }

      return {
        content: [{ type: "text", text: `Answer: ${result.answers.join(", ")}` }],
        details: {
          question: params.question,
          options: params.options,
          answers: result.answers,
          cancelled: false,
        },
      };
    },
  };
}
