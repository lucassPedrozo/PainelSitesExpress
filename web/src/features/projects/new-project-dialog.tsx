import { useState, type FormEvent } from "react";
import { FolderPlus, Loader2, ScanText } from "lucide-react";
import { toast } from "sonner";
import { createProject } from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { MAX_PROJECT_NAME } from "@shared/project-fields.js";
import { parseSiteUrl, projectNameFromUrl, type SiteCopyDraft } from "./site-copy";
import { SignatureOption, SourceChoice } from "./site-copy-dialog";

type Kind = "site" | "content" | "copy" | "files";

/** O que abre depois de criado: a cópia fiel, ou a extração do conteúdo de outro site. */
export type ProjectFollowUp = { copy: SiteCopyDraft } | { extractUrl: string };

const KINDS: Array<{ value: Kind; title: string; hint: string }> = [
  {
    value: "site",
    title: "Site para publicar",
    hint: "Um site já desenvolvido — com o Claude, por exemplo. O painel cria o repositório no GitHub e publica.",
  },
  {
    value: "content",
    title: "Site novo com o conteúdo de outro",
    hint: "O painel extrai textos, imagens e páginas de um site no ar, e o Claude cria um site novo com esse material.",
  },
  {
    value: "copy",
    title: "Cópia fiel",
    hint: "Um site igual a outro que já existe, sem criar nada novo. Pelo endereço ou pelos arquivos.",
  },
  {
    value: "files",
    title: "Só arquivos",
    hint: "Um lugar para guardar material. Fica fora dos contadores e do Dashboard.",
  },
];

/**
 * Cria um projeto no painel, sem pasta no Drive: para o site que não nasceu de
 * uma coleta (feito inteiro com o Claude, sem repositório ainda), para o site
 * novo feito com o conteúdo de outro, para a cópia fiel de um site que já existe
 * e para o material que chega por fora do formulário.
 */
export function NewProjectDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Recebe o id do projeto criado — quem chama relê a lista e o abre. */
  onCreated: (projectId: string, kind: "site" | "files", followUp: ProjectFollowUp | null) => Promise<unknown> | void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent layout="sectioned" className="sm:max-w-2xl">
        {open && <NewProjectForm onCancel={() => onOpenChange(false)} onCreated={onCreated} />}
      </DialogContent>
    </Dialog>
  );
}

function NewProjectForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (projectId: string, kind: "site" | "files", followUp: ProjectFollowUp | null) => Promise<unknown> | void;
}) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind>("site");
  const [copyMode, setCopyMode] = useState<"url" | "files">("url");
  const [copyUrl, setCopyUrl] = useState("");
  const [signature, setSignature] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCopy = kind === "copy";
  const isContent = kind === "content";
  const asksUrl = isCopy || isContent;
  const urlTrimmed = copyUrl.trim();
  const urlValid = Boolean(parseSiteUrl(urlTrimmed));
  const urlInvalid = urlTrimmed !== "" && !urlValid;
  // Com um site de origem, o endereço já diz o nome: não precisa digitar duas vezes.
  const trimmed = name.trim() || (asksUrl ? projectNameFromUrl(urlTrimmed) : "");
  const urlRequired = isContent || (isCopy && copyMode === "url");
  const ready = Boolean(trimmed) && (!asksUrl || (urlRequired ? urlValid : !urlInvalid));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    try {
      const { project } = await createProject({ name: trimmed, kind: kind === "files" ? "files" : "site" });
      toast.success(`Projeto ${project.name} criado`);
      await onCreated(
        project.id,
        kind === "files" ? "files" : "site",
        isCopy
          ? { copy: { mode: copyMode, url: urlTrimmed, signature } }
          : isContent
            ? { extractUrl: urlTrimmed }
            : null,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível criar o projeto.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <FolderPlus className="size-4" />
          Novo projeto
        </DialogTitle>
        <DialogDescription>
          Criado aqui no painel, sem pasta no Drive. Os arquivos ficam guardados no próprio painel.
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-5">
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Para que serve</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {KINDS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={kind === option.value}
                onClick={() => setKind(option.value)}
                className={cn(
                  "rounded-lg border p-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                  kind === option.value
                    ? "border-primary/40 bg-primary/5 ring-1 ring-primary/30"
                    : "hover:bg-accent",
                )}
              >
                <span className="block text-sm font-medium">{option.title}</span>
                <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{option.hint}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {isContent && (
          <div className="space-y-1.5">
            <Label htmlFor="novo-projeto-origem">Endereço do site de onde vem o conteúdo</Label>
            <Input
              id="novo-projeto-origem"
              value={copyUrl}
              placeholder="https://cliente.com.br"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={urlInvalid}
              onChange={(event) => setCopyUrl(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {urlInvalid
                ? "Esse endereço não é válido. Exemplo: https://cliente.com.br"
                : "O painel lê as páginas pelo menu e pelo sitemap e guarda textos, imagens, contatos e documentos na pasta “conteudo-do-site” do projeto. Depois é só gerar com o Claude."}
            </p>
          </div>
        )}

        {isCopy && (
          <>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">De onde vem o site</legend>
              <SourceChoice mode={copyMode} onChange={setCopyMode} />
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="novo-projeto-endereco">
                {copyMode === "url" ? "Endereço do site" : "Endereço do original (opcional)"}
              </Label>
              <Input
                id="novo-projeto-endereco"
                value={copyUrl}
                placeholder="https://cliente.com.br"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={urlInvalid}
                onChange={(event) => setCopyUrl(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {urlInvalid
                  ? "Esse endereço não é válido. Exemplo: https://cliente.com.br"
                  : copyMode === "url"
                    ? "O painel abre o site, copia as páginas e compara o resultado com o original."
                    : "Os arquivos são pedidos no próximo passo. Com o endereço, o painel compara os dois."}
              </p>
            </div>
          </>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="novo-projeto-nome">Nome do projeto</Label>
          <Input
            id="novo-projeto-nome"
            value={name}
            autoFocus
            maxLength={MAX_PROJECT_NAME}
            placeholder={(asksUrl && projectNameFromUrl(urlTrimmed)) || "cliente.com.br"}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
            aria-describedby="novo-projeto-nome-dica"
          />
          <p id="novo-projeto-nome-dica" className="text-xs text-muted-foreground">
            De preferência o domínio do site: ele já preenche a publicação e o nome do repositório.
          </p>
        </div>

        {isCopy && <SignatureOption id="novo-projeto-assinatura" checked={signature} onChange={setSignature} />}

        {error && <p className="text-sm text-destructive">{error}</p>}
      </DialogBody>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancelar
        </Button>
        <Button type="submit" disabled={!ready || saving}>
          {saving ? <Loader2 className="animate-spin" /> : isContent ? <ScanText /> : <FolderPlus />}
          {isCopy && copyMode === "url" ? "Criar e copiar o site" : isContent ? "Criar e extrair o conteúdo" : "Criar projeto"}
        </Button>
      </DialogFooter>
    </form>
  );
}
