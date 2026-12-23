"""One chronological migration chain for the disposable Adventure databases."""
from pathlib import Path
import sys

DIRECTORY = Path(__file__).resolve().parents[1] / "supabase" / "migrations"


def migrations():
    return sorted([*DIRECTORY.glob("*_adventure_*.sql"), DIRECTORY / "20261220120000_email_members.sql"])


if __name__ == "__main__":
    if len(sys.argv) == 1:
        for path in migrations():
            print(path.name)
    else:
        # Keep the party test's pre-equipment save fixture between the two phases.
        folder = Path(sys.argv[1])
        files = migrations()
        cut = files.index(DIRECTORY / "20261219140000_adventure_equipment.sql")
        for name, paths in (("base", files[:cut]), ("upgrades", files[cut:])):
            (folder / f"{name}.sql").write_text(
                "".join(f"\\i supabase/migrations/{path.name}\n" for path in paths), encoding="utf-8"
            )
