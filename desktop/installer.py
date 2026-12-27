"""Generate the per-user Windows Installer from the clean Dayleaf package tree."""
import argparse
from hashlib import sha256
from pathlib import Path
import subprocess
from uuid import UUID, uuid5
from xml.etree import ElementTree as ET

PRODUCT = "拾页 Dayleaf"
UPGRADE = UUID("28d790ad-7f58-4a4d-a412-cfce9241f261")
PROJECT = "https://github.com/mingmingde5106/Dayleaf"
add = ET.SubElement


def identifier(name):
    return "D" + sha256(name.encode("utf-8")).hexdigest()[:24]


def manifest(stage, version):
    root = ET.Element("Wix", xmlns="http://schemas.microsoft.com/wix/2006/wi")
    product = add(root, "Product", Id="*", Name=PRODUCT, Manufacturer="Dayleaf",
                  Version=version, Language="2052", Codepage="936", UpgradeCode=str(UPGRADE))
    add(product, "Package", InstallerVersion="500", Compressed="yes", InstallScope="perUser",
        InstallPrivileges="limited", Platform="x64", SummaryCodepage="936")
    add(product, "MajorUpgrade", DowngradeErrorMessage="已安装更新版本的拾页 Dayleaf。")
    add(product, "MediaTemplate", EmbedCab="yes", CompressionLevel="high")
    add(product, "Icon", Id="Dayleaf.ico", SourceFile=str(stage / "dist" / "icon.ico"))
    for name, value in (("ARPPRODUCTICON", "Dayleaf.ico"), ("ARPURLINFOABOUT", PROJECT),
                        ("ARPHELPLINK", PROJECT + "/issues"), ("ARPURLUPDATEINFO", PROJECT + "/releases")):
        add(product, "Property", Id=name, Value=value)
    target = add(product, "Directory", Id="TARGETDIR", Name="SourceDir")
    local = add(target, "Directory", Id="LocalAppDataFolder")
    programs = add(local, "Directory", Id="LocalPrograms", Name="Programs")
    install = add(programs, "Directory", Id="INSTALLFOLDER", Name="Dayleaf")
    feature = add(product, "Feature", Id="Dayleaf", Title=PRODUCT, Level="1")

    def component(parent, name):
        key = identifier("component/" + name)
        add(feature, "ComponentRef", Id=key)
        node = add(parent, "Component", Id=key, Guid=str(uuid5(UPGRADE, name)), Win64="yes")
        add(node, "RegistryValue", Root="HKCU", Key=r"Software\Dayleaf\Installer",
            Name=key, Type="string", Value=version, KeyPath="yes")
        return node

    def directory(path, parent):
        # Install only staged files. Application data lives outside this tree.
        key = path.relative_to(stage).as_posix()
        group = component(parent, key)
        add(group, "RemoveFolder", Id=identifier("remove/" + key), On="uninstall")
        if path == stage:
            add(group, "RemoveFolder", Id="RemoveLocalProgramsIfEmpty", Directory="LocalPrograms", On="uninstall")
        for item in sorted(path.iterdir()):
            file_id = identifier(item.relative_to(stage).as_posix())
            if item.is_dir():
                directory(item, add(parent, "Directory", Id=file_id, Name=item.name))
            else:
                add(group, "File", Id=file_id, Name=item.name, Source=str(item), Checksum="yes")

    directory(stage, install)
    for folder in ("DesktopFolder", "ProgramMenuFolder"):
        node = component(add(target, "Directory", Id=folder), folder)
        add(node, "Shortcut", Id="Start" + folder, Name=PRODUCT,
            Target="[INSTALLFOLDER]Dayleaf.exe", WorkingDirectory="INSTALLFOLDER",
            Icon="Dayleaf.ico", IconIndex="0", Description="随手记录，按项目回顾")
    return ET.ElementTree(root)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path)
    parser.add_argument("version")
    parser.add_argument("tools", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    work = args.stage.resolve().parent
    manifest(args.stage.resolve(), args.version).write(work / "Dayleaf.wxs", encoding="utf-8", xml_declaration=True)
    subprocess.run([args.tools / "candle.exe", "-nologo", "-arch", "x64", "Dayleaf.wxs"],
                   cwd=work, check=True)
    # This MSI deliberately has no per-machine mode. ICE91 warns about user-only folders.
    subprocess.run([args.tools / "light.exe", "-nologo", "-spdb", "-sice:ICE91",
                    "-out", args.output, "Dayleaf.wixobj"],
                   cwd=work, check=True)
