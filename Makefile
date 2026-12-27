UUID = active-ports@unsafezero
EXT_DIR = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
BUNDLE = $(UUID).shell-extension.zip
SCHEMA = schemas/org.gnome.shell.extensions.active-ports.gschema.xml
NESTED_RES ?= 1920x1080

.PHONY: compile-schemas pack install-bundle install uninstall enable disable prefs test-nested

compile-schemas:
	glib-compile-schemas schemas/

pack: compile-schemas
	gnome-extensions pack --force \
		--extra-source=src \
		--extra-source=LICENSE \
		--schema=$(SCHEMA) \
		-o .
	@echo "Built bundle: $(CURDIR)/$(BUNDLE)"

install-bundle: pack
	rm -rf $(EXT_DIR)
	gnome-extensions install --force $(BUNDLE)
	@echo "Installed $(BUNDLE). Enable it with 'make enable' (if upgrading an already-loaded version on Wayland, log out/in once to reload cached JS modules)."

install: compile-schemas
	mkdir -p $(dir $(EXT_DIR))
	ln -sfn $(CURDIR) $(EXT_DIR)
	@echo "Installed symlink: $(EXT_DIR) -> $(CURDIR)"

uninstall:
	rm -rf $(EXT_DIR)

enable: install
	gnome-extensions enable $(UUID)

disable:
	gnome-extensions disable $(UUID)

prefs:
	gnome-extensions prefs $(UUID)

test-nested: install
	MUTTER_DEBUG_DUMMY_MODE_SPECS=$(NESTED_RES) dbus-run-session -- gnome-shell --nested --wayland
