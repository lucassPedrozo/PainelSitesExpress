import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Project } from "@/lib/api";
import { ClaudeGallery } from "./claude-gallery";

const projeto = { id: "p1" } as Project;
const ARQUIVOS = [
  "celular-1.png",
  "celular-10.png",
  "celular-2.png",
  "desktop-1.png",
  "desktop-2.png",
  "1440px-1.png",
  "servicos-desktop-1.png",
  "768px-1.png",
];

const imagens = () =>
  within(screen.getByRole("list")).getAllByRole("button").map((botao) => botao.querySelector("img")!.getAttribute("src")!);

describe("a galeria das telas", () => {
  it("abre no computador, em 1280 px e no Início; troca de dispositivo, resolução e página", async () => {
    const user = userEvent.setup();
    render(<ClaudeGallery project={projeto} arquivos={ARQUIVOS} versao={0} />);

    expect(imagens().map((src) => decodeURIComponent(src))).toEqual([
      expect.stringContaining("desktop-1.png"),
      expect.stringContaining("desktop-2.png"),
    ]);
    expect(screen.getByText(/Cada imagem junta duas telas seguidas da página, uma embaixo da outra/)).toBeInTheDocument();

    await user.click(within(screen.getByRole("group", { name: "Página" })).getByRole("button", { name: /Servicos/ }));
    expect(imagens()).toHaveLength(1);

    await user.click(within(screen.getByRole("group", { name: "Resolução" })).getByRole("button", { name: "1440 px" }));
    // Em 1440 px só há o Início: a página volta para ele, com o aviso.
    expect(imagens().map((src) => decodeURIComponent(src))).toEqual([expect.stringContaining("1440px-1.png")]);
    expect(screen.getByText(/Nesta resolução, só o Início foi fotografado/)).toBeInTheDocument();

    await user.click(within(screen.getByRole("group", { name: "Dispositivo" })).getByRole("button", { name: /Celular/ }));
    // Na ordem dos números, e não na alfabética.
    expect(imagens().map((src) => decodeURIComponent(src).match(/celular-\d+/)![0])).toEqual(["celular-1", "celular-2", "celular-10"]);
    expect(screen.queryByRole("group", { name: "Resolução" })).not.toBeInTheDocument();
  });

  it("sem tela nenhuma, o aviso de vazio", () => {
    render(<ClaudeGallery project={projeto} arquivos={[]} versao={0} />);
    expect(screen.getByText("Nenhuma tela fotografada ainda.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Dispositivo" })).not.toBeInTheDocument();
  });
});
