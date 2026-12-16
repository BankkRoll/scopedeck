import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { templatesList } from "@/ipc/workspace";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import {
  WEAKNESS_FAMILIES,
  templateForFamily,
  templateOverwrites,
  weaknessFamily,
  type TemplateField,
  type TemplateFields,
  type WeaknessLike,
} from "@/domain/report-templates";
import { queryKeys } from "@/query/keys";
import { Callout } from "./form-step";

/** Props for {@link TemplatePicker}. */
export interface TemplatePickerProps {
  id: string;
  current: TemplateFields;
  /** The selected weakness; its built-in template is suggested first. */
  weakness: WeaknessLike | null;
  onApply: (fields: TemplateFields) => void;
}

interface Choice {
  value: string;
  label: string;
  fields: TemplateFields;
}

const FIELD_LABEL: Record<TemplateField, string> = {
  title: "title",
  description: "description",
  impact: "impact",
};

function listFields(fields: readonly TemplateField[]): string {
  const labels = fields.map((field) => FIELD_LABEL[field]);
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1) ?? ""}`;
}

/**
 * The "Report Template" step: a searchable list of the hacker's saved templates and the built-in
 * weakness skeletons. As on hackerone.com, applying a template over written content asks first
 * and names exactly which fields would be replaced.
 */
export function TemplatePicker({ id, current, weakness, onApply }: TemplatePickerProps) {
  const saved = useQuery({ queryKey: queryKeys.templates, queryFn: templatesList });
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState<{ choice: Choice; overwrites: TemplateField[] } | null>(null);
  const suggested = weakness ? weaknessFamily(weakness) : null;

  const choices = useMemo<Choice[]>(
    () => [
      ...(saved.data ?? []).map((template) => ({
        value: `saved:${template.id}`,
        label: template.name,
        fields: {
          title: template.title,
          vulnerabilityInformation: template.vulnerabilityInformation,
          impact: template.impact,
        },
      })),
      ...WEAKNESS_FAMILIES.map((family) => {
        const template = templateForFamily(family);
        return {
          value: `builtin:${family}`,
          label: template.label,
          fields: {
            title: "",
            vulnerabilityInformation: template.vulnerabilityInformation,
            impact: template.impact,
          },
        };
      }),
    ],
    [saved.data],
  );

  const options = useMemo<ComboboxOption[]>(() => {
    const groupOf = (choice: Choice) =>
      choice.value === `builtin:${suggested ?? ""}`
        ? "Suggested for this weakness"
        : choice.value.startsWith("saved:")
          ? "Your templates"
          : "Vulnerability templates";
    const order = ["Suggested for this weakness", "Your templates", "Vulnerability templates"];
    return choices
      .map((choice) => ({ value: choice.value, label: choice.label, group: groupOf(choice) }))
      .toSorted((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  }, [choices, suggested]);

  const apply = (choice: Choice) => {
    onApply(choice.fields);
    setPending(null);
  };

  return (
    <div className="flex flex-col gap-3">
      <Combobox
        id={id}
        aria-label="Report template"
        value={selected}
        placeholder="Select a report template"
        searchPlaceholder="Search templates"
        emptyText="No templates match"
        options={options}
        onChange={(value) => {
          const choice = choices.find((candidate) => candidate.value === value);
          setSelected(value);
          if (!choice) return;
          const overwrites = templateOverwrites(current, choice.fields);
          if (overwrites.length === 0) apply(choice);
          else setPending({ choice, overwrites });
        }}
      />
      {pending ? (
        <Callout
          tone="warning"
          title={`Applying this template will replace the report's ${listFields(pending.overwrites)}.`}
        >
          <p>Any changes you have made will be lost.</p>
          <div className="mt-2.5 flex justify-end gap-2">
            <Button
              size="sm"
              onClick={() => {
                setPending(null);
                setSelected(null);
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                apply(pending.choice);
              }}
            >
              Apply template
            </Button>
          </div>
        </Callout>
      ) : null}
    </div>
  );
}
