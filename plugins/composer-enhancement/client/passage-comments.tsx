import {
  defineTranslations,
  useComposers,
  useTranslation,
  type PluginClientContext,
  type PluginTimelineItemProps,
} from "@getpaseo/plugin/client";
import { Icon, Markdown, TextInput } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import { memo, useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { z } from "zod";
import {
  formatPassageComment,
  segmentPassages,
  type PassageBlock,
} from "../shared/passage-comments";

const messages = defineTranslations({
  resources: {
    en: {
      quote: "Quote",
      quoteLabel: "Quote: {{passage}}",
      quoting: "Quoting",
      comment: "Comment",
      commentPlaceholder: "Write a comment…",
      cancel: "Cancel",
      save: "Save to draft",
      noComposer: "Open this agent's composer to save a comment.",
    },
    "zh-CN": {
      quote: "引用",
      quoteLabel: "引用：{{passage}}",
      quoting: "引用",
      comment: "批注",
      commentPlaceholder: "写下批注…",
      cancel: "取消",
      save: "保存到草稿",
      noComposer: "请先打开该智能体的输入框再保存批注。",
    },
  },
});

const REPLY_KIND = "passage-reply";

const replySchema = z.object({
  text: z.string(),
  phase: z.enum(["streaming", "complete"]),
});

const isWeb = Platform.OS === "web";

function preview(text: string): string {
  const line =
    text
      .replace(/^ {0,3}(?:`{3,}|~{3,})[^\n]*(?:\n|$)/, "")
      .trim()
      .split("\n")[0] ?? "";
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}

const QuoteButton = memo(function QuoteButton({
  theme,
  quote,
  visible,
  onFocusChange,
  onPress,
}: {
  theme: PluginTheme;
  quote: string;
  visible: boolean;
  onFocusChange: (focused: boolean) => void;
  onPress: () => void;
}) {
  const { t } = useTranslation(messages);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("quoteLabel", { passage: preview(quote) })}
      onPress={onPress}
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
      hitSlop={6}
      style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
        opacity: visible ? 1 : 0,
        backgroundColor: hovered || pressed ? theme.colors.surface2 : "transparent",
      })}
    >
      <Icon name="Quote" size={14} color={theme.colors.foregroundMuted} />
      {/* Selecting across blocks copies the reply, not the button labels. */}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, userSelect: "none" }}>
        {t("quote")}
      </Text>
    </Pressable>
  );
});

const PassageRow = memo(function PassageRow({
  block,
  theme,
  gap,
  open,
  onQuote,
}: {
  block: PassageBlock;
  theme: PluginTheme;
  gap: number;
  open: boolean;
  onQuote: (block: PassageBlock) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const quote = block.quote;
  // Touch screens have no hover, so the button stays on screen there.
  const visible = !isWeb || hovered || focused || open;
  return (
    <View
      style={{ marginTop: gap, marginStart: block.depth * 16, flexDirection: "row", alignItems: "flex-start", gap: 8 }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Markdown>{block.source}</Markdown>
      </View>
      {quote !== null ? (
        <QuoteButton
          theme={theme}
          quote={quote}
          visible={visible}
          onFocusChange={setFocused}
          onPress={() => onQuote(block)}
        />
      ) : (
        <View style={{ width: 0 }} />
      )}
    </View>
  );
});

function CommentEditor({
  theme,
  quote,
  canSave,
  onCancel,
  onSave,
}: {
  theme: PluginTheme;
  quote: string;
  canSave: boolean;
  onCancel: () => void;
  onSave: (comment: string) => void;
}) {
  const { t } = useTranslation(messages);
  const [comment, setComment] = useState("");
  const ready = canSave && comment.trim() !== "";
  const buttonStyle = (primary: boolean, enabled: boolean) => ({
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: primary ? theme.colors.accent : theme.colors.surface2,
    opacity: enabled ? 1 : 0.5,
  });
  return (
    <View
      testID="passage-comment-editor"
      style={{
        marginTop: 8,
        padding: 12,
        gap: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("quoting")}</Text>
      <View
        testID="passage-comment-preview"
        style={{ borderLeftWidth: 3, borderLeftColor: theme.colors.border, paddingLeft: 8 }}
      >
        <Markdown>{quote}</Markdown>
      </View>
      <TextInput
        accessibilityLabel={t("comment")}
        placeholder={t("commentPlaceholder")}
        placeholderTextColor={theme.colors.foregroundMuted}
        value={comment}
        onChangeText={setComment}
        multiline
        autoFocus
        onKeyPress={(event) => {
          if (event.nativeEvent.key === "Escape") onCancel();
        }}
        style={{
          minHeight: 60,
          padding: 8,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: theme.colors.border,
          color: theme.colors.foreground,
          backgroundColor: theme.colors.surface0,
        }}
      />
      {!canSave ? (
        <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>{t("noComposer")}</Text>
      ) : null}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Pressable accessibilityRole="button" onPress={onCancel} style={buttonStyle(false, true)}>
          <Text style={{ color: theme.colors.foreground }}>{t("cancel")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !ready }}
          disabled={!ready}
          onPress={() => onSave(comment)}
          style={buttonStyle(true, ready)}
        >
          <Text style={{ color: theme.colors.accentForeground }}>{t("save")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function PassageReply({
  agentId,
  item,
  theme,
  layout,
}: PluginTimelineItemProps<z.output<typeof replySchema>>) {
  const { text, phase } = item.data;
  const blocks = useMemo(() => segmentPassages(text, phase), [text, phase]);
  const [composer] = useComposers({ agentId });
  const [open, setOpen] = useState<number | null>(null);
  const blockGap = layout.compact ? 12 : 16;
  const openBlock = open === null ? null : blocks[open];
  const quote = openBlock?.quote ?? null;

  return (
    <View testID="passage-reply" style={{ paddingVertical: 12 }}>
      {blocks.map((block, index) => (
        <View key={index}>
          <PassageRow
            block={block}
            theme={theme}
            gap={index === 0 ? 0 : block.listContinues ? 4 : blockGap}
            open={open === index}
            onQuote={() => setOpen(index)}
          />
          {open === index && quote !== null ? (
            <CommentEditor
              key={`${index}:${quote}`}
              theme={theme}
              quote={block.preview ?? quote}
              canSave={composer !== undefined}
              onCancel={() => setOpen(null)}
              onSave={(comment) => {
                if (!composer) return;
                composer.insertText(formatPassageComment({
                  kind: block.kind,
                  location: block.location,
                  quote,
                  comment,
                }));
                setOpen(null);
                void composer.focus().catch(() => undefined);
              }}
            />
          ) : null}
        </View>
      ))}
    </View>
  );
}

/** Quote buttons on assistant replies. Sent messages stay host rows, so images and inline references remain. */
export function addPassageComments(client: PluginClientContext): () => void {
  const removers = [
    client.addTimelineTransformer({
      id: "passage-reply",
      query: { itemType: "assistant_message" },
      transform({ item, phase }) {
        if (item.text.trim() === "") return undefined;
        return {
          items: [
            { type: "plugin", kind: REPLY_KIND, version: 1, data: { text: item.text, phase } },
          ],
        };
      },
    }),
    client.addTimelineRenderer({
      kind: REPLY_KIND,
      version: 1,
      schema: replySchema,
      Component: PassageReply,
    }),
  ];
  return () => {
    for (const remove of removers) void remove();
  };
}
