class DiveMicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(Math.max(128, Math.floor(sampleRate / 50)));
    this.at = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.at++] = ch[i];
        if (this.at >= this.buf.length) {
          this.port.postMessage(this.buf.slice(0));
          this.at = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("dive-mic", DiveMicProcessor);
