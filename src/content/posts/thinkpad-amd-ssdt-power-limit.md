---
title: 用增量 SSDT 替代 RyzenAdj 解锁 ThinkPad AMD 功耗墙
published: 2026-12-10
category: Linux
description: 特码的狗屎功耗墙又卡功耗，用 RyzenAdj 还卡死系统
legacyPath: posts/Linux/thinkpad-amd-ssdt-power-limit.html
---

## 问题

ThinkPad P14s Gen 5 AMD（Ryzen 7 PRO 8840HS，`21MEA002CD`，BIOS `R2LET41W` / EC `R2LHT30W`）在 Linux 下即使切到 `performance` 档，持续满载仍会被 Lenovo 固件的 `DYTC -> SCPF -> SSTT -> \_SB.ALIB(0x0C)` 压回 `46°C` 壳温墙、`29W` 壳温保底功耗（`STT_MIN`）和 `36W` 长时功耗（`SPPT`）。

常见解法是用 systemd 定时循环调用 `ryzenadj` 硬覆盖，但这会触发严重的 SMU 死锁

- 固件 `SSDT2` 中的 `A018` 通过 ACPI 互斥锁 `\_SB.AM00` 访问 MP1 SMU mailbox（`0x03B10528 / 0x03B10578 / 0x03B10998`）
- `ryzenadj` 从用户态通过 `libpci` 直接读写完全相同的三个寄存器，不拿 `\_SB.AM00` 锁
- 只要循环写入与 EC 触发的 `_Q4B -> DYTC -> SSTT -> A018` 并发重叠，MP1 SMU 就会永久挂死，随后连锁出现 `AE_AML_LOOP_TIMEOUT` -> `xhci_hcd` 拒绝从 D3hot 唤醒 -> `amdgpu: SMU: No response` / `Failed to disable gfxoff!` -> 整机硬冻死

## 思路

以下为基米氖的思路

1. **只改源头表，不再和 EC 抢邮箱**：反编译本机 `DSDT` 可见，各档位功耗与壳温参数明文存放在可变 Package `\_SB.PCI0.LPC0.EC0.HKEY.STTS` 中，列索引由 `STTI`（21 项）定义。实测这台机器上 `amd-pmf` 不改写功耗墙，真正控制 `performance` 档限额的是 `STTS[16]`（`MBID=1, TICF=0x0D, TICC=0x00110000, FLPF=0x36`）。
2. **用增量 SSDT 而不是整体替换 DSDT**：`DSDT` 里写死了 `GNVS`/`MNVS`/`ONVS`/`CNVS` 等 BIOS 运行时分配的 ACPI NVS 物理内存地址，整体覆盖 `DSDT.aml` 在更新 BIOS 或修改硬件/BIOS 选项后容易出现地址错位。改用内核 `CONFIG_ACPI_TABLE_UPGRADE=y` 从 initrd 追加一张独立的小 `SSDT`，完全不动原厂 `DSDT`。
3. **模块级 AML + 严格指纹校验**：使用模块级 AML 在加载表时立即执行（早于设备 `_INI` 和首次 `DYTC`，不创建多余 ACPI 设备）。写入前严格校验 `STTI`/`STTS` 类型与长度、唯一行命中、风扇档 `FLPF == 0x36`，以及 5 列原厂值全部匹配；未来 BIOS 若改了结构或默认值，补丁自动静默跳过。
4. **参数调整（`STTS[16]`）**：
   - `0x22`（`STT_APU` 壳温上限）：`46.0°C`（`0x2E00`）-> `55.0°C`（`0x3700`）
   - `0x2E`（`STT_MIN` 壳温保底）：`29W`（`0x7148`）-> `42W`（`0xA410`）
   - `0x07`（`SPPT` 长时功耗）：`36W`（`0x8CA0`）-> `42W`（`0xA410`）
   - `0x06`（`FPPT` 短时峰值）：保留原厂 `51W`（`0xC738`，仅校验）
   - `0x03`（`Tctl` 核心温墙）：`96°C`（`0x60`）-> `85°C`（`0x55`）

> 注意事项：
> - 需要内核开启 `CONFIG_ACPI_TABLE_UPGRADE=y` 且关闭 Secure Boot / kernel lockdown（`lockdown=none`）。
> - `ALIB(0x0C)` 里 `--apu-slow-limit` 对应的是 `STTI` 已有列 `0x13`（MP1 `0x23`），**不是** `0x09`（MP1 `0x1F`，那是 PROCHOT 恢复斜率）。
> - 放宽壳温后高负载时机身表面会更热，适合桌面或支架外接使用；`STTS[16]` 不区分插拔电，离电时手动切到 `balanced` 即可。

## 完整代码

### `ssdt.asl`

```asl title="ssdt.asl" collapse
/*
 * ThinkPad P14s Gen 5 AMD (21MEA002CD, BIOS R2LET41W / EC R2LHT30W)
 *
 * Additive SSDT loaded via initrd ACPI table upgrade (CONFIG_ACPI_TABLE_UPGRADE).
 * Mutates \_SB.PCI0.LPC0.EC0.HKEY.STTS performance entry (MBID=1, TICF=0x0D,
 * TICC=0x00110000, FLPF=0x36) in-place at table-load time via module-level AML,
 * leaving the firmware DSDT untouched.
 *
 * Strictly validates the table layout, unique row match, and stock factory
 * values before writing; if a future BIOS changes any of them, this becomes
 * a harmless no-op.
 *
 * Target changes on STTS[16] (performance, FLPF=0x36 dual-fan curve kept):
 *   0x22 (STT_APU): 0x2E00 (46.0 C)   -> 0x3700 (55.0 C)
 *   0x2E (STT_MIN): 0x7148 (29000 mW) -> 0xA410 (42000 mW)
 *   0x07 (SPPT):    0x8CA0 (36000 mW) -> 0xA410 (42000 mW)
 *   0x06 (FPPT):    0xC738 (51000 mW) -> kept at 51000 mW (verified only)
 *   0x03 (Tctl):    0x0060 (96 C)     -> 0x0055 (85 C)
 */
DefinitionBlock ("", "SSDT", 2, "CUSTOM", "RYZNBST", 0x00000001)
{
    External (\_SB.PCI0.LPC0.EC0.HKEY.STTI, PkgObj)
    External (\_SB.PCI0.LPC0.EC0.HKEY.STTS, PkgObj)

    Scope (\_SB)
    {
        Method (RBST, 0, Serialized)
        {
            If ((!CondRefOf (\_SB.PCI0.LPC0.EC0.HKEY.STTI) || !CondRefOf (\_SB.PCI0.LPC0.EC0.HKEY.STTS)))
            {
                Return (Zero)
            }

            If (((ObjectType (\_SB.PCI0.LPC0.EC0.HKEY.STTI) != 0x04) || (ObjectType (\_SB.PCI0.LPC0.EC0.HKEY.STTS) != 0x04)))
            {
                Return (Zero)
            }

            If ((SizeOf (\_SB.PCI0.LPC0.EC0.HKEY.STTI) != 0x15))
            {
                Return (Zero)
            }

            /* Find unique matching row: MBID=1, TICF=0x0D, TICC=0x00110000 */
            Local0 = Zero
            Local1 = SizeOf (\_SB.PCI0.LPC0.EC0.HKEY.STTS)
            Local3 = 0xFFFFFFFF
            Local4 = Zero
            While ((Local0 < Local1))
            {
                Local2 = DerefOf (\_SB.PCI0.LPC0.EC0.HKEY.STTS [Local0])
                If ((ObjectType (Local2) == 0x04))
                {
                    If (((DerefOf (Local2 [0x00]) == 0x01) && ((DerefOf (Local2 [0x01]) == 0x0D) && (DerefOf (Local2 [0x02]) == 0x00110000))))
                    {
                        Local3 = Local0
                        Local4++
                    }
                }

                Local0++
            }

            If ((Local4 != One))
            {
                Return (Zero)
            }

            /* Verify fan profile and all five stock columns before committing */
            Local2 = DerefOf (\_SB.PCI0.LPC0.EC0.HKEY.STTS [Local3])
            If ((DerefOf (Local2 [0x07]) != 0x36))
            {
                Return (Zero)
            }

            Local0 = Zero
            Local4 = Zero
            While ((Local0 < 0x15))
            {
                Local1 = DerefOf (\_SB.PCI0.LPC0.EC0.HKEY.STTI [Local0])
                Local5 = (Local0 + 0x08)
                If ((Local1 == 0x22))
                {
                    If ((((Local4 & 0x01) != Zero) || (DerefOf (Local2 [Local5]) != 0x2E00)))
                    {
                        Return (Zero)
                    }

                    Local2 [Local5] = 0x3700
                    Local4 |= 0x01
                }
                ElseIf ((Local1 == 0x2E))
                {
                    If ((((Local4 & 0x02) != Zero) || (DerefOf (Local2 [Local5]) != 0x7148)))
                    {
                        Return (Zero)
                    }

                    Local2 [Local5] = 0xA410
                    Local4 |= 0x02
                }
                ElseIf ((Local1 == 0x07))
                {
                    If ((((Local4 & 0x04) != Zero) || (DerefOf (Local2 [Local5]) != 0x8CA0)))
                    {
                        Return (Zero)
                    }

                    Local2 [Local5] = 0xA410
                    Local4 |= 0x04
                }
                ElseIf ((Local1 == 0x06))
                {
                    If ((((Local4 & 0x08) != Zero) || (DerefOf (Local2 [Local5]) != 0xC738)))
                    {
                        Return (Zero)
                    }

                    Local4 |= 0x08
                }
                ElseIf ((Local1 == 0x03))
                {
                    If ((((Local4 & 0x10) != Zero) || (DerefOf (Local2 [Local5]) != 0x60)))
                    {
                        Return (Zero)
                    }

                    Local2 [Local5] = 0x55
                    Local4 |= 0x10
                }

                Local0++
            }

            If ((Local4 != 0x1F))
            {
                Return (Zero)
            }

            \_SB.PCI0.LPC0.EC0.HKEY.STTS [Local3] = Local2
            Return (One)
        }

        RBST ()
    }
}
```

### NixOS 配置

直接把编译出的未压缩 `newc` CPIO 挂到 `boot.initrd.prepend`（自动排在 AMD microcode 之后、压缩 initramfs 主体之前）：

```nix
{ pkgs, ... }:
let
  ryzenBoostAcpi =
    pkgs.runCommand "ryzen-boost-acpi"
      {
        nativeBuildInputs = with pkgs; [
          acpica-tools
          cpio
        ];
      }
      ''
        mkdir -p "$out" kernel/firmware/acpi
        iasl -p ./ssdt-ryzen-boost "${./ssdt.asl}"
        cp ssdt-ryzen-boost.aml kernel/firmware/acpi/ssdt-ryzen-boost.aml
        find kernel | LC_ALL=C sort | cpio --reproducible -o -H newc > "$out/ssdt-ryzen-boost.cpio"
      '';
in
{
  boot.initrd.prepend = [ "${ryzenBoostAcpi}/ssdt-ryzen-boost.cpio" ];
}
```

### 通用 Linux 打包方式

```sh
mkdir -p kernel/firmware/acpi
iasl -p ./ssdt-ryzen-boost ssdt.asl
cp ssdt-ryzen-boost.aml kernel/firmware/acpi/
find kernel | LC_ALL=C sort | cpio --reproducible -o -H newc > /boot/ssdt-ryzen-boost.cpio
```

在 bootloader（如 `systemd-boot`）的启动项里将 `/ssdt-ryzen-boost.cpio` 作为额外的 `initrd` 放在主 initramfs 之前即可。

## 验证与适配其他 ThinkPad

冷重启后检查：

```sh
# 1. 确认内核已安装 SSDT 且无 ACPI 报错
journalctl -b 0 -k | grep -iE "Table Upgrade|RYZNBST|ACPI Error"
# 预期: ACPI: Table Upgrade: install [SSDT-CUSTOM- RYZNBST]

# 2. 查看 SMU 实时生效值（切到 performance 档）
sudo cat /sys/kernel/debug/amd_pmf/current_power_limits
# 预期: spl:51000 fppt:51000 sppt:41001 sppt_apu_only:0 stt_min:42000 stt[APU]:0 stt[HS2]: 0
```

如需适配其他 ThinkPad AMD 机型，先导出并反编译本机 `DSDT`，搜索 `Name (STTI` 和 `Name (STTS` 核对对应行的 `MBID / TICF / TICC / FLPF` 与原厂数值，并用 `acpiexec -di` 挂全部原表仿真确认后再上机：

```sh
sudo cat /sys/firmware/acpi/tables/DSDT > DSDT.aml
iasl -d DSDT.aml
```
