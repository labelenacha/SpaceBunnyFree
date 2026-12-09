use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager, PhysicalPosition, PhysicalSize, WebviewWindow,
};

/// Posición del cursor en píxeles físicos de pantalla. El frontend la usa para
/// decidir si la ventana debe dejar pasar los clics (cursor fuera del conejo).
#[tauri::command]
fn cursor_position(window: WebviewWindow) -> Result<(f64, f64), String> {
    let p = window.cursor_position().map_err(|e| e.to_string())?;
    Ok((p.x, p.y))
}

/// Cierra la app (opción "Salir" del menú de clic derecho).
#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![cursor_position, quit])
        .setup(|app| {
            let win = app
                .get_webview_window("main")
                .expect("falta la ventana main");

            // La ventana transparente cubre el área de trabajo del monitor
            // principal (toda la pantalla menos la barra de tareas), así el
            // "suelo" del conejo queda justo encima de la barra.
            if let Some(m) = win.primary_monitor()? {
                let wa = m.work_area();
                win.set_position(PhysicalPosition::new(wa.position.x, wa.position.y))?;
                win.set_size(PhysicalSize::new(wa.size.width, wa.size.height))?;
            }
            win.set_ignore_cursor_events(true)?;
            win.show()?;

            // Icono en la bandeja del sistema para poder cerrar la app
            // (la ventana no aparece en la barra de tareas).
            let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("SpaceBunny")
                .menu(&menu)
                .on_menu_event(|app, event| {
                    if event.id.as_ref() == "quit" {
                        app.exit(0);
                    }
                })
                .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error al iniciar SpaceBunny");
}
