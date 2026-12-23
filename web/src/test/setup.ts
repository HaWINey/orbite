// jsdom n'a pas de canevas : les dessins en pixels doivent survivre à un contexte absent.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
