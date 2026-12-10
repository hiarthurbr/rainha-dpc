'use client';

import {
  Alert,
  Button,
  Card,
  Chip,
  Description,
  Input,
  Label,
  ListBox,
  Select,
  Spinner,
  Switch,
  Table,
  TextArea,
  TextField,
  toast,
  type ButtonProps
} from '@heroui/react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorText, formatDate } from '@/lib/client';

// ---- avisos (toasts do HeroUI) -------------------------------------------------------------------------------

type Notify = (message: string, bad?: boolean) => void;
const notify: Notify = (message, bad = false) => {
  if (bad) toast.danger(message, { timeout: 8000 });
  else toast.success(message);
};
/** Mantido como hook para os componentes continuarem iguais; o aviso em si é global (Toast.Provider no layout raiz). */
export const useToast = (): Notify => notify;

// ---- botão assíncrono: bloqueia durante a ação e mostra o erro em aviso ------------------------------------------

type ActionProps = Omit<ButtonProps, 'onPress' | 'isPending'> & { onAction: () => Promise<unknown> | unknown };

export function ActionButton({ onAction, isDisabled, children, ...rest }: ActionProps) {
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return (
    <Button
      {...rest}
      isDisabled={isDisabled}
      isPending={busy}
      onPress={async () => {
        setBusy(true);
        try {
          await onAction();
        } catch (error) {
          notify(errorText(error), true);
        } finally {
          if (mounted.current) setBusy(false);
        }
      }}
    >
      {({ isPending }) => (
        <>
          {isPending ? <Spinner color="current" size="sm" /> : null}
          {children as ReactNode}
        </>
      )}
    </Button>
  );
}

// ---- peças de tela ------------------------------------------------------------------------------------------

export type BadgeKind = 'ok' | 'warn' | 'bad' | 'info' | '';
const CHIP_COLOR = { ok: 'success', warn: 'warning', bad: 'danger', info: 'accent', '': 'default' } as const;

export function Badge({ kind = '', children }: { kind?: BadgeKind; children: ReactNode }) {
  return (
    <Chip size="sm" variant="soft" color={CHIP_COLOR[kind]}>
      {children}
    </Chip>
  );
}

export function PageHead({ title, children, actions, eyebrow }: { title: string; children?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <div className="eyebrow">{eyebrow ?? 'Rainha das Sete'}</div>
        <h1 className="text-[28px] font-semibold leading-tight tracking-tight">{title}</h1>
        {children ? <p className="mt-1.5 max-w-3xl text-[15px] text-muted">{children}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** Grade das páginas: cartões lado a lado, `wide` ocupa a linha inteira. */
export function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">{children}</div>;
}

export function Panel({
  title,
  description,
  actions,
  wide,
  children
}: {
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Card className={`panel ${wide ? 'col-span-full' : ''}`}>
      {title ? (
        <Card.Header className="flex-row items-start justify-between gap-3">
          <div className="min-w-0">
            <Card.Title className="text-base">{title}</Card.Title>
            {description ? <p className="mt-0.5 text-[13px] font-normal text-muted">{description}</p> : null}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </Card.Header>
      ) : null}
      <Card.Content className="flex flex-col gap-4">{children}</Card.Content>
    </Card>
  );
}

/** Estado vazio com ícone e, se houver, a ação que resolve. */
export function EmptyState({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-9 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-accent/10 text-2xl text-accent">{icon}</span>
      <strong className="mt-1 text-[15px] font-semibold">{title}</strong>
      {children ? <p className="max-w-sm text-sm text-muted">{children}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function Loading({ error }: { error?: string | null }) {
  if (error) {
    return (
      <Alert status="danger" className="m-6">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Title>{error}</Alert.Title>
        </Alert.Content>
      </Alert>
    );
  }
  return (
    <div className="flex items-center gap-3 p-6 text-muted">
      <Spinner size="sm" /> Carregando…
    </div>
  );
}

export function Notice({ status = 'warning', children }: { status?: 'warning' | 'accent' | 'danger' | 'success'; children: ReactNode }) {
  return (
    <Alert status={status}>
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Description>{children}</Alert.Description>
      </Alert.Content>
    </Alert>
  );
}

export function BackLink({ href, children = '← Voltar' }: { href: string; children?: ReactNode }) {
  return (
    <Link href={href} className="text-sm font-medium text-link hover:underline">
      {children}
    </Link>
  );
}

export const Muted = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted">{children}</p>;

type DeviceLike = { retired: boolean; online: boolean; inSync: boolean; localChanges: boolean };

export function DeviceBadges({ device }: { device: DeviceLike }) {
  if (device.retired) return <Badge kind="bad">aposentado</Badge>;
  return (
    <div className="flex flex-wrap gap-1">
      {device.online ? <Badge kind="ok">online</Badge> : <Badge kind="warn">offline</Badge>}
      {device.inSync ? <Badge kind="ok">política em dia</Badge> : <Badge kind="warn">política pendente</Badge>}
      {device.localChanges ? <Badge kind="warn">alteração local</Badge> : null}
    </div>
  );
}

export const When = ({ value }: { value: string | null | undefined }) => <>{formatDate(value)}</>;

// ---- tabela --------------------------------------------------------------------------------------------------

export type DataRow = { id: string; cells: ReactNode[] };

/** Tabela do HeroUI. Com `onRowAction`, a linha inteira abre o detalhe (teclado incluído). */
export function DataTable({
  label,
  columns,
  rows,
  onRowAction
}: {
  label: string;
  columns: string[];
  rows: DataRow[];
  onRowAction?: (id: string) => void;
}) {
  return (
    <Table>
      <Table.ScrollContainer>
        <Table.Content aria-label={label} className="min-w-[560px]" onRowAction={onRowAction ? (key) => onRowAction(String(key)) : undefined}>
          <Table.Header>
            {columns.map((column, index) => (
              <Table.Column key={`${column}-${index}`} isRowHeader={index === 0}>
                {column}
              </Table.Column>
            ))}
          </Table.Header>
          <Table.Body>
            {rows.map((row) => (
              <Table.Row key={row.id} id={row.id}>
                {row.cells.map((cell, index) => (
                  <Table.Cell key={index}>{cell}</Table.Cell>
                ))}
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}

// ---- campos de formulário -------------------------------------------------------------------------------------

type InputAttrs = { placeholder?: string; min?: number; max?: number; step?: number };

export function TextInput({
  label,
  value,
  onChange,
  description,
  mono,
  type = 'text',
  inputProps,
  ...rest
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  description?: ReactNode;
  mono?: boolean;
  type?: 'text' | 'password' | 'url' | 'number';
  inputProps?: InputAttrs;
  isRequired?: boolean;
  maxLength?: number;
  minLength?: number;
  autoComplete?: string;
  name?: string;
}) {
  return (
    <TextField fullWidth value={value} onChange={onChange} type={type} {...rest}>
      <Label>{label}</Label>
      <Input className={mono ? 'mono' : undefined} {...inputProps} />
      {description ? <Description>{description}</Description> : null}
    </TextField>
  );
}

export function TextAreaInput({
  label,
  value,
  onChange,
  rows = 4,
  mono,
  description
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  mono?: boolean;
  description?: ReactNode;
}) {
  return (
    <TextField fullWidth value={value} onChange={onChange}>
      <Label>{label}</Label>
      <TextArea className={mono ? 'mono' : undefined} rows={rows} spellCheck={false} />
      {description ? <Description>{description}</Description> : null}
    </TextField>
  );
}

/** `id` vazio ("") é uma opção válida (por exemplo, "Padrão"): o ListBox não aceita id vazio, então é mapeado. */
const EMPTY = '__empty__';

export function SelectInput({
  label,
  value,
  onChange,
  options
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ id: string; label: string }>;
}) {
  return (
    <Select fullWidth value={value === '' ? EMPTY : value} onChange={(key) => onChange(key === EMPTY || key == null ? '' : String(key))}>
      <Label>{label}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {options.map((option) => (
            <ListBox.Item key={option.id || EMPTY} id={option.id || EMPTY} textValue={option.label}>
              {option.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

export function Toggle({
  title,
  help,
  checked,
  onChange
}: {
  title: string;
  help?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Switch isSelected={checked} onChange={onChange} className="items-start">
      <Switch.Content>
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
        <span className="text-sm font-medium">{title}</span>
      </Switch.Content>
      {help ? <Description className="basis-full pl-[calc(var(--switch-width,2.5rem)+0.5rem)] text-xs">{help}</Description> : null}
    </Switch>
  );
}
