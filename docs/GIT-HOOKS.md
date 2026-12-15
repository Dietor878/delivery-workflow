# Hooks de git

El paquete instala dos hooks de git que comprueban cada commit antes de crearlo. Valen para el commit del agente, el de la persona a mano y el de cualquier herramienta.

| Hook | Qué comprueba | Si falla |
| --- | --- | --- |
| `commit-msg` | El mensaje, con el mismo `check-commit.sh` de `commit-changes`. Los commits de merge, `fixup!` y `squash!` no se comprueban. | El commit no se crea. El mensaje dice la forma correcta y los tipos válidos. |
| `pre-commit` | Que ningún fichero preparado se llame `.env`, en cualquier carpeta. `.env.example`, `.env.sample` y parecidos pasan. | El commit no se crea. El mensaje nombra la ruta, nunca el contenido. |

## Instalarlos

`/delivery-workflow` los instala solo cuando `/check-status` dice `Hooks de git: faltan` o `desactualizados`. A mano, desde la raíz del proyecto:

```bash
bash .claude/skills/commit-changes/scripts/install-git-hooks.sh
```

En opencode, Cursor y Codex la skill está en `.agents/skills/commit-changes/`. Lanzarlo otra vez no cambia nada.

Los hooks se escriben en la carpeta de hooks común del repositorio, así que valen también en los worktrees. Son ficheros escritos en esa carpeta (`.git/hooks`), y `apm update` no los cambia. `commit-msg` llama al `check-commit.sh` de la skill instalada, no a una copia, así que `apm update` sí actualiza esa comprobación. Para actualizar los hooks, vuelve a lanzar el script. El `check-commit.sh` lo buscan en `.claude/skills/` y en `.agents/skills/`, primero en la raíz del worktree y después en la copia principal. Si no lo encuentran, el commit pasa y el hook avisa por stderr: quitar el paquete no bloquea los commits.

## Si ya hay hooks

El script no pisa nada:

- Con `core.hooksPath` (Husky y parecidos), no escribe y lo dice.
- Con un `commit-msg` o un `pre-commit` que no son del paquete, no los toca.

En los dos casos escribe la línea que hay que añadir al hook existente. Esa línea ejecuta el hook del paquete con `install-git-hooks.sh --run` y lleva la ruta absoluta del script en esa máquina. Si `core.hooksPath` apunta a una carpeta versionada, cada máquina ajusta la ruta a la suya. Si el script no está en esa ruta, la línea avisa por stderr y deja pasar el commit. Con la línea ya añadida, `/check-status` dice `instalados`.

## El estado

`/check-status` escribe `Hooks de git:` con uno de estos valores:

| Valor | Significa |
| --- | --- |
| `instalados` | Los dos hooks son del paquete o ya llaman al del paquete. |
| `faltan` | Falta `commit-msg` o `pre-commit`. |
| `desactualizados` | Un hook del paquete ya no coincide con el actual, o perdió el permiso de ejecución. Lanzar el script lo reescribe. |
| `otro gestor` | `core.hooksPath` o un hook propio, sin la línea de encadenado. No bloquea. |
| `no se pudo comprobar` | Falta la skill `commit-changes` o `install-git-hooks.sh --status` falla. No bloquea. |

## Límites

- Con `git commit --no-verify`, git salta los dos hooks.
- La comprobación del `.env` mira el nombre del fichero, no su contenido: no busca secretos en otros ficheros.
- El paquete no los instala en su propio repositorio.
