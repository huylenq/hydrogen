import { useGT } from "gt-react-native";
/* Evidence rows are controlled and positional; keep their keys stable while labels and text are edited. */
/* oxlint-disable react/no-array-index-key */
import type { CrewContextSource, CrewDraftContext } from "@t3tools/client-runtime/crew-draft";
import { useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, ScrollView, View } from "react-native";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";

// Sent to the bot as evidence, so this label remains English.
const DEFAULT_EVIDENCE_LABEL = "Selected evidence";

export function CrewContextEditor({
  context,
  sources,
  onChange,
  onClose,
}: {
  context: CrewDraftContext;
  sources: ReadonlyArray<CrewContextSource>;
  onChange: (context: CrewDraftContext) => void;
  onClose: () => void;
}) {
  const [showSources, setShowSources] = useState(false);
  const gt = useGT();
  const evidence = context.evidence ?? [];
  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1 bg-sheet pt-4"
      >
        <View className="flex-row items-center justify-between border-b border-border px-4 py-3">
          <Text className="text-lg font-t3-bold">{gt`Task context`}</Text>
          <ControlPill label={gt`Done`} variant="primary" onPress={onClose} />
        </View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}
        >
          <Text className="text-xs leading-normal text-foreground-muted">
            {gt`Choose what the bot needs. Full history and file contents are not included automatically.`}
          </Text>
          {(
            [
              ["goal", gt`Task goal`, gt`What are we trying to achieve?`],
              ["currentState", gt`Current state`, gt`What is implemented, failing, or undecided?`],
              [
                "expectedResult",
                gt`Expected result`,
                gt`For example: the three most important findings`,
              ],
            ] as const
          ).map(([field, label, placeholder]) => (
            <View key={field} className="gap-2">
              <Text className="text-xs font-t3-medium text-foreground-muted">{label}</Text>
              <TextInput
                accessibilityLabel={label}
                placeholder={placeholder}
                multiline
                maxLength={16000}
                value={context[field] ?? ""}
                onChangeText={(value) => onChange({ ...context, [field]: value })}
                className="min-h-20 rounded-xl border border-border bg-card px-3 py-2 text-sm"
              />
            </View>
          ))}
          <View className="gap-2">
            <Text className="text-xs font-t3-medium text-foreground-muted">
              {gt`Constraints (one per line)`}
            </Text>
            <TextInput
              accessibilityLabel={gt`Constraints`}
              multiline
              maxLength={16000}
              value={context.constraints?.join("\n") ?? ""}
              onChangeText={(value) => onChange({ ...context, constraints: value.split("\n") })}
              className="min-h-20 rounded-xl border border-border bg-card px-3 py-2 text-sm"
            />
          </View>
          {sources.length ? (
            <ControlPill
              variant="pill"
              label={showSources ? gt`Hide task excerpts` : gt`Choose task excerpts`}
              onPress={() => setShowSources(!showSources)}
            />
          ) : null}
          {showSources
            ? sources.map((source) => (
                <View key={source.id} className="gap-2 rounded-xl border border-border bg-card p-3">
                  <Text className="text-xs text-foreground-muted">{source.displayLabel}</Text>
                  <Text numberOfLines={4} className="text-sm">
                    {source.text}
                  </Text>
                  <ControlPill
                    variant="pill"
                    label={gt`Add excerpt`}
                    disabled={
                      evidence.length >= 20 ||
                      evidence.some(
                        (item) => item.label === source.label && item.text === source.text,
                      )
                    }
                    onPress={() =>
                      onChange({
                        ...context,
                        evidence: [...evidence, { label: source.label, text: source.text }],
                      })
                    }
                  />
                </View>
              ))
            : null}
          {evidence.map((item, index) => (
            <View key={index} className="gap-2 rounded-xl border border-border bg-card p-3">
              <TextInput
                accessibilityLabel={gt`Evidence ${{ number: index + 1 }} label`}
                maxLength={256}
                value={item.label}
                className="text-xs font-t3-medium"
                onChangeText={(value) =>
                  onChange({
                    ...context,
                    evidence: evidence.map((entry, position) =>
                      position === index ? { ...entry, label: value } : entry,
                    ),
                  })
                }
              />
              <TextInput
                accessibilityLabel={gt`Evidence ${{ number: index + 1 }} text`}
                multiline
                maxLength={16000}
                value={item.text}
                className="max-h-52 min-h-20 text-sm"
                onChangeText={(value) =>
                  onChange({
                    ...context,
                    evidence: evidence.map((entry, position) =>
                      position === index ? { ...entry, text: value } : entry,
                    ),
                  })
                }
              />
              <ControlPill
                variant="pill"
                label={gt`Remove excerpt`}
                onPress={() =>
                  onChange({
                    ...context,
                    evidence: evidence.filter((_, position) => position !== index),
                  })
                }
              />
            </View>
          ))}
          <ControlPill
            variant="pill"
            label={gt`Paste code, a diff, or logs`}
            disabled={evidence.length >= 20}
            onPress={() =>
              onChange({
                ...context,
                evidence: [...evidence, { label: DEFAULT_EVIDENCE_LABEL, text: "" }],
              })
            }
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
