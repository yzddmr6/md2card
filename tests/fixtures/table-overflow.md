# 表格真实行高回归

| 项目或工具 | 仓库或项目名称 | 实际用途 |
|---|---|---|
| AOSP mkbootimg | `Android开源项目：platform/system/tools/mkbootimg` | 生成和反向解析Android boot image |
| Qualcomm Linux镜像工具 | `GitHub：qualcomm-linux/kmake-image` | 参考高通平台装载主线内核和DTB的方式 |
| 小米平板Linux项目 | `GitHub：TheMojoMan/xiaomi-pipa` | 参考相邻小米平板使用旧版boot image承载主线内核的方案 |
| 小米平板Linux项目 | `GitHub：sonicepro/Linux-xiaomi-sheng` | 对照另一台小米平板的启动镜像和Linux槽设计 |
| Qualcomm ABL公开实现 | `GitHub：SHIFTPHONES/android_bootable_bootloader_edk2` | 理解ABL选择DTB、应用overlay和跳转内核的控制流程 |
| ABL使用的overlay引擎 | `Android开源项目：platform/system/libufdt` | 按ABL实际算法复现DTBO合并，替代不兼容的`fdtoverlay`测试 |
| Device Tree Compiler | `kernel.org：utils/dtc/dtc` | 编译、反编译DTB；其`fdtoverlay`只用于对照，不能代替libufdt |
| Android Platform-Tools | `Android SDK Platform-Tools` | 使用`fastboot`查询设备并执行临时启动 |
| QEMU | `QEMU项目`，版本8.2.2 | 在通用ARM64虚拟机中验证内核、initramfs、earlycon和修复前后的崩溃路径 |
| BusyBox | `BusyBox项目` | 为最小initramfs提供`init`、DHCP、telnet和基础命令 |
| udevadm | `systemd项目` | 记录USB设备的remove/add事件，判断ABL是否真正交接给内核 |

表 1：首次启动阶段使用的公开项目与工具。
