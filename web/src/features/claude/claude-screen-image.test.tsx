import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeScreenImage } from "./claude-screen-image";

/**
 * A tela que falha enquanto o site é gerado (o motor fotografando de novo)
 * tenta outra vez sozinha, em vez de ficar com o ícone de imagem quebrada.
 */

const SRC = "/api/projects/p/claude/images/telas?path=desktop-1.png&v=10";
const imagem = (container: HTMLElement) => container.querySelector("img")!;

describe("ClaudeScreenImage", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("falhou: mostra que carrega e tenta de novo com outro endereço; chegou, aparece", () => {
    const { container } = render(<ClaudeScreenImage src={SRC} alt="" />);
    expect(screen.getByLabelText("Carregando a tela")).toBeInTheDocument();

    fireEvent.error(imagem(container));
    expect(imagem(container).getAttribute("src")).toBe(SRC);
    act(() => vi.advanceTimersByTime(1500));
    expect(imagem(container).getAttribute("src")).toBe(`${SRC}&r=1`);

    fireEvent.load(imagem(container));
    expect(imagem(container)).not.toHaveClass("invisible");
    expect(screen.queryByLabelText("Carregando a tela")).not.toBeInTheDocument();
  });

  it("depois de várias tentativas, diz que a tela não está lá", () => {
    const { container } = render(<ClaudeScreenImage src={SRC} alt="" />);
    for (let tentativa = 0; tentativa < 6; tentativa++) {
      fireEvent.error(imagem(container));
      act(() => vi.advanceTimersByTime(1500 * (tentativa + 1)));
    }
    expect(imagem(container).getAttribute("src")).toBe(`${SRC}&r=6`);
    fireEvent.error(imagem(container));
    expect(screen.getByText("Tela indisponível")).toBeInTheDocument();
  });

  it("uma versão nova da imagem recomeça do zero", () => {
    const { container, rerender } = render(<ClaudeScreenImage src={SRC} alt="" />);
    fireEvent.error(imagem(container));
    act(() => vi.advanceTimersByTime(1500));
    rerender(<ClaudeScreenImage src={SRC.replace("v=10", "v=11")} alt="" />);
    expect(imagem(container).getAttribute("src")).toBe(SRC.replace("v=10", "v=11"));
  });
});
