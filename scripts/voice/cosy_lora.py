"""CosyVoice3 LLM(Qwen2)에 붙이는 아주 작은 LoRA. peft 없이 직접(목소리마다 어댑터를 바꿔 끼우기 쉽게).

- inject_lora(qwen, rank, alpha): q/k/v/o/gate/up/down 선형층을 LoraLinear로 감싼다
- 학습: 어댑터 하나("fit". ModuleDict 키로 "train"은 nn.Module.train과 겹친다)를 만들어 학습
- 서버: add_adapter(qwen, 이름, state) 로 여러 목소리를 올려 두고 set_adapter(qwen, 이름 | None) 로 고른다
"""

import math

import torch
from torch import nn

TARGETS = ("q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj")


class LoraLinear(nn.Module):
    def __init__(self, base: nn.Linear, rank: int, alpha: float, dropout: float = 0.0):
        super().__init__()
        self.base = base
        self.rank, self.scale = rank, alpha / rank
        self.drop = nn.Dropout(dropout)
        self.adapters = nn.ModuleDict()
        self.active: str | None = None
        self.add("fit", train=True)
        self.active = "fit"

    def add(self, name: str, train: bool = False):
        A = nn.Linear(self.base.in_features, self.rank, bias=False)
        B = nn.Linear(self.rank, self.base.out_features, bias=False)
        nn.init.kaiming_uniform_(A.weight, a=math.sqrt(5))
        nn.init.zeros_(B.weight)
        m = nn.Sequential(A, B).to(self.base.weight.device)
        for p in m.parameters():
            p.requires_grad_(train)
        self.adapters[name] = m

    def forward(self, x):
        y = self.base(x)
        if self.active is not None and self.active in self.adapters:
            ad = self.adapters[self.active]
            y = y + ad[1](ad[0](self.drop(x).to(ad[0].weight.dtype))).to(y.dtype) * self.scale
        return y


def _lora_modules(root: nn.Module):
    return [(n, m) for n, m in root.named_modules() if isinstance(m, LoraLinear)]


def inject_lora(root: nn.Module, rank: int = 16, alpha: float = 32, dropout: float = 0.0) -> int:
    count = 0
    for name, mod in list(root.named_modules()):
        for child_name, child in list(mod.named_children()):
            if isinstance(child, nn.Linear) and child_name in TARGETS:
                setattr(mod, child_name, LoraLinear(child, rank, alpha, dropout))
                count += 1
    return count


def lora_state(root: nn.Module, adapter: str = "fit") -> dict:
    out = {}
    for n, m in _lora_modules(root):
        ad = m.adapters[adapter]
        out[f"{n}.A"] = ad[0].weight.detach().cpu().clone()
        out[f"{n}.B"] = ad[1].weight.detach().cpu().clone()
    return out


def add_adapter(root: nn.Module, name: str, state: dict):
    for n, m in _lora_modules(root):
        if name not in m.adapters:
            m.add(name)
        ad = m.adapters[name]
        ad[0].weight.data.copy_(state[f"{n}.A"].to(ad[0].weight.device))
        ad[1].weight.data.copy_(state[f"{n}.B"].to(ad[1].weight.device))


@torch.no_grad()
def set_adapter(root: nn.Module, name: str | None):
    """목소리를 고른다. 고른 어댑터를 원래 가중치에 합쳐 둔다(W += B·A·scale) → 말할 때 추가 계산 없음.
    층마다 따로 계산하면(합치지 않으면) 문장 만드는 속도가 1.5배쯤 느려졌다(문장 사이 텀)."""
    for _, m in _lora_modules(root):
        m.active = None  # forward에서 따로 더하지 않는다
        merged = getattr(m, "merged", None)
        if merged == name:
            continue
        if merged is not None:  # 이전 목소리를 빼고
            ad = m.adapters[merged]
            m.base.weight.data -= (ad[1].weight @ ad[0].weight).to(m.base.weight.dtype) * m.scale
        if name is not None and name in m.adapters:
            ad = m.adapters[name]
            m.base.weight.data += (ad[1].weight @ ad[0].weight).to(m.base.weight.dtype) * m.scale
            m.merged = name
        else:
            m.merged = None
