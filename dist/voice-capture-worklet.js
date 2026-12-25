// 采集端 AudioWorklet：把麦克风重采样到 16 kHz，凑满 3200 采样（6400 字节）就抛一帧。
// 帧长与远端 capture.js 一致，服务端按这个长度切包。
class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = [];
    this.position = 0;
    this.packet = new Int16Array(3200);
    this.used = 0;
    this.enabled = false;
    this.port.onmessage = (event) => {
      this.enabled = event.data === "start";
      this.buffer = [];
      this.position = 0;
      this.used = 0;
    };
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!this.enabled || !channel) return true;
    const ratio = sampleRate / 16000;
    for (let i = 0; i < channel.length; i++) this.buffer.push(channel[i]);
    while (this.position + 1 < this.buffer.length) {
      const index = Math.floor(this.position);
      const weight = this.position - index;
      const value = Math.max(-1, Math.min(1,
        this.buffer[index] * (1 - weight) + this.buffer[index + 1] * weight));
      this.packet[this.used++] = Math.round(value * (value < 0 ? 32768 : 32767));
      if (this.used === this.packet.length) {
        this.port.postMessage(this.packet.buffer, [this.packet.buffer]);
        this.packet = new Int16Array(3200);
        this.used = 0;
      }
      this.position += ratio;
    }
    const consumed = Math.floor(this.position);
    if (consumed > 0) {
      this.buffer = this.buffer.slice(consumed);
      this.position -= consumed;
    }
    return true;
  }
}

registerProcessor("voice-capture", VoiceCapture);
